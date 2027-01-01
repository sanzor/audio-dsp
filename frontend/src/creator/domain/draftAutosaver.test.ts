import { beforeEach, describe, expect, it, vi } from "vitest";
import { DraftAutosaver, IDLE_MS, MAX_MS, RETRY_MS } from "./draftAutosaver";

class Refused extends Error {}

function setup() {
  const sends: { id: number; content: string; resolve: () => void; reject: (e: Error) => void }[] = [];
  const saved: string[] = [];
  const saver = new DraftAutosaver<string>({
    send: (id, content) =>
      new Promise<void>((resolve, reject) => {
        sends.push({ id, content, resolve, reject });
      }),
    onSaved: (_id, content) => saved.push(content),
    isPermanent: (e) => e instanceof Refused,
    timers: {
      set: (run, ms) => setTimeout(run, ms),
      clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
  });
  const edit = (content: string, id = 1) => saver.update(id, content, content);
  const sent = () => sends.map((s) => s.content);
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const settle = async (ok: boolean, error = new Error("offline"), index = sends.length - 1) => {
    if (ok) sends[index].resolve();
    else sends[index].reject(error);
    await pass(0);
  };
  return { saver, sends, saved, edit, sent, pass, settle };
}

beforeEach(() => {
  vi.useFakeTimers();
});

describe("when it sends", () => {
  it("sends the latest content once the changes pause", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS - 1);
    t.edit("ab");
    await t.pass(IDLE_MS - 1);
    expect(t.sent()).toEqual([]);
    await t.pass(1);
    expect(t.sent()).toEqual(["ab"]);
  });

  it("sends at the latest MAX_MS after the first change while editing goes on", async () => {
    const t = setup();
    for (let i = 0; i * 500 < MAX_MS; i++) {
      t.edit(`v${i}`);
      await t.pass(500);
    }
    expect(t.sent()).toEqual([`v${MAX_MS / 500 - 1}`]);
  });

  it("sends nothing without a change, and the same key again is not a change", async () => {
    const t = setup();
    await t.pass(MAX_MS);
    await t.saver.flush(1);
    t.edit("a");
    await t.pass(IDLE_MS);
    await t.settle(true);
    await t.pass(MAX_MS * 10);
    expect(t.sent()).toEqual(["a"]);
    expect(t.saver.status(1)).toBe("saved");
  });

  it("waits while held and sends on release when the time has passed", async () => {
    const t = setup();
    t.saver.hold(1, true);
    t.edit("a");
    await t.pass(MAX_MS * 2);
    expect(t.sent()).toEqual([]);
    t.saver.hold(1, false);
    expect(t.saver.status(1)).toBe("saving");
    await t.pass(0);
    expect(t.sent()).toEqual(["a"]);
  });

  it("flush sends at once, also while held", async () => {
    const t = setup();
    t.saver.hold(1, true);
    t.edit("a");
    const done = t.saver.flush(1);
    await t.pass(0);
    await t.settle(true);
    await expect(done).resolves.toBeUndefined();
    expect(t.saved).toEqual(["a"]);
  });
});

describe("one send at a time", () => {
  it("sends the latest next, and an older response leaves newer content unsaved", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS);
    t.edit("ab");
    t.edit("abc");
    await t.pass(MAX_MS);
    expect(t.sent()).toEqual(["a"]);
    await t.settle(true);
    expect(t.sent()).toEqual(["a", "abc"]);
    expect(t.saver.unsaved(1)).toBe("abc");
    await t.settle(true);
    expect(t.saver.unsaved(1)).toBeNull();
  });

  it("flush waits for the running send and then sends what came after", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS);
    t.edit("ab");
    const done = t.saver.flush(1);
    await t.settle(true);
    expect(t.sent()).toEqual(["a", "ab"]);
    await t.settle(true);
    await done;
    expect(t.saver.status(1)).toBe("saved");
  });

  it("keeps drafts apart", async () => {
    const t = setup();
    t.edit("a", 1);
    t.edit("b", 2);
    await t.pass(IDLE_MS);
    expect(t.sends.map((s) => s.id)).toEqual([1, 2]);
  });
});

describe("failures", () => {
  it("keeps the edits and retries with increasing delay until it works", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS);
    for (const [i, delay] of [...RETRY_MS, RETRY_MS.at(-1)!].entries()) {
      await t.settle(false);
      expect(t.saver.status(1)).toBe("failed");
      await t.pass(delay - 1);
      expect(t.sends).toHaveLength(i + 1);
      await t.pass(1);
      expect(t.sends).toHaveLength(i + 2);
    }
    await t.settle(true);
    expect(t.saver.status(1)).toBe("saved");
    expect(t.saved).toEqual(["a"]);
  });

  it("does not retry a refusal by itself, but does on the next change and on flush", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS);
    await t.settle(false, new Refused("403"));
    t.saver.retryNow();
    await t.pass(MAX_MS * 100);
    expect(t.sent()).toEqual(["a"]);
    expect(t.saver.unsaved(1)).toBe("a");

    t.edit("ab");
    await t.pass(IDLE_MS);
    expect(t.sent()).toEqual(["a", "ab"]);
    await t.settle(false, new Refused("403"));

    const done = t.saver.flush(1);
    const rejected = expect(done).rejects.toThrow("403");
    await t.pass(0);
    await t.settle(false, new Refused("403"));
    await rejected;
    await t.pass(MAX_MS * 100);
    expect(t.sent()).toEqual(["a", "ab", "ab"]);
  });

  it("retries at once when back online", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS);
    await t.settle(false);
    t.saver.retryNow();
    await t.pass(0);
    expect(t.sent()).toEqual(["a", "a"]);
  });

  it("does not resend a refused send just because its timer ran out meanwhile", async () => {
    const t = setup();
    t.edit("a");
    const done = t.saver.flush(1);
    const rejected = expect(done).rejects.toThrow();
    await t.pass(MAX_MS);
    await t.settle(false, new Refused("400"));
    await rejected;
    await t.pass(MAX_MS);
    expect(t.sent()).toEqual(["a"]);
  });
});

describe("saveThen", () => {
  it("stores the content as of the call, runs the action, and sends later edits only after it", async () => {
    const t = setup();
    t.edit("a");
    let finish!: () => void;
    const seen: string[][] = [];
    const done = t.saver.saveThen(1, () => {
      seen.push([...t.saved]);
      return new Promise<void>((resolve) => (finish = resolve));
    });
    t.edit("ab");
    await t.pass(0);
    expect(t.sent()).toEqual(["a"]);
    await t.settle(true);
    await t.pass(MAX_MS);
    expect(seen).toEqual([["a"]]);
    expect(t.sent()).toEqual(["a"]);
    expect(t.saver.unsaved(1)).toBe("ab");
    finish();
    await done;
    await t.pass(0);
    expect(t.sent()).toEqual(["a", "ab"]);
  });

  it("does not run the action when storing fails", async () => {
    const t = setup();
    t.edit("a");
    const action = vi.fn();
    const done = t.saver.saveThen(1, action);
    const rejected = expect(done).rejects.toThrow("offline");
    await t.pass(0);
    await t.settle(false);
    await rejected;
    expect(action).not.toHaveBeenCalled();
    expect(t.saver.unsaved(1)).toBe("a");
  });

  it("holds back sends of edits made while it runs on a draft with nothing unsaved", async () => {
    const t = setup();
    let finish!: () => void;
    const done = t.saver.saveThen(1, () => new Promise<void>((resolve) => (finish = resolve)));
    await t.pass(0);
    t.edit("a");
    await t.pass(MAX_MS);
    expect(t.sent()).toEqual([]);
    finish();
    await done;
    await t.pass(0);
    expect(t.sent()).toEqual(["a"]);
  });

  it("makes a flush wait until the action is done", async () => {
    const t = setup();
    let finish!: () => void;
    const done = t.saver.saveThen(1, () => new Promise<void>((resolve) => (finish = resolve)));
    await t.pass(0);
    t.edit("a");
    const flushed = t.saver.flush(1);
    await t.pass(0);
    expect(t.sent()).toEqual([]);
    finish();
    await done;
    await t.pass(0);
    await t.settle(true);
    await flushed;
    expect(t.sent()).toEqual(["a"]);
  });
});

describe("cancel and reset", () => {
  it("cancel drops pending content and later changes", async () => {
    const t = setup();
    t.edit("a");
    t.saver.cancel(1);
    t.edit("ab");
    await t.pass(MAX_MS);
    expect(t.sent()).toEqual([]);
    expect(t.saver.hasUnsaved()).toBe(false);
  });

  it("reset ignores a response still on its way and never retries it", async () => {
    const t = setup();
    t.edit("a");
    await t.pass(IDLE_MS);
    t.edit("ab");
    t.saver.reset();
    await t.settle(false);
    await t.pass(MAX_MS * 100);
    expect(t.sent()).toEqual(["a"]);
    expect(t.saved).toEqual([]);
  });
});
