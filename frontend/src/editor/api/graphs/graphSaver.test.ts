import { beforeEach, describe, expect, it, vi } from "vitest";
import { GraphSaver, type GraphSaverDeps, type SavedInfo, type SaveRequest } from "./graphSaver";

interface Call {
  request: SaveRequest;
  ok: () => Promise<void>;
  fail: (error: Error) => Promise<void>;
}

class Permanent extends Error {}
class Gone extends Permanent {}

// Lets the promise callbacks run.
const settled = () => vi.advanceTimersByTimeAsync(0);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("GraphSaver", () => {
  let calls: Call[];
  let store: Map<number, string>;
  let user: string | null;
  let onSaved: ReturnType<typeof vi.fn<(result: string, info: SavedInfo) => void>>;
  let saver: GraphSaver<string>;

  const sent = () => calls.map((call) => call.request.state);
  const edit = (state: string, { graphId = 1, workspaceId = 10, dragging = false, savedKey = "a" } = {}) =>
    saver.change(graphId, { state, key: state }, { workspaceId, savedKey, dragging });

  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    calls = [];
    store = new Map();
    user = "u1";
    onSaved = vi.fn<(result: string, info: SavedInfo) => void>();
    const deps: GraphSaverDeps<string> = {
      send: (request) =>
        new Promise((resolve, reject) => {
          calls.push({
            request,
            ok: async () => { resolve(request.state); await settled(); },
            fail: async (error) => { reject(error); await settled(); },
          });
        }),
      onSaved,
      publish: (id, state) => store.set(id, state),
      unpublish: (id) => store.delete(id),
      isPermanent: (error) => error instanceof Permanent,
      isGone: (error) => error instanceof Gone,
      userId: () => user,
      now: () => Date.now(),
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as number),
    };
    saver = new GraphSaver(deps);
    edit("a");
  });

  it("sends nothing for a graph that was only opened", async () => {
    await wait(60_000);
    saver.flush(1);
    await saver.save(1);

    expect(calls).toHaveLength(0);
    expect(saver.status(1)).toBe("saved");
    expect(saver.hasUnsaved()).toBe(false);
  });

  it("sends the latest content 1 s after the last change", async () => {
    edit("b");
    await wait(900);
    edit("c");
    await wait(900);
    expect(calls).toHaveLength(0);
    expect(saver.status(1)).toBe("saving");
    expect(saver.hasUnsaved()).toBe(true);

    await wait(100);
    expect(sent()).toEqual(["c"]);
    await calls[0].ok();
    expect(saver.status(1)).toBe("saved");
    expect(saver.hasUnsaved()).toBe(false);
    expect(store.size).toBe(0);
  });

  it("sends at the latest 10 s after the first change while edits go on", async () => {
    for (let i = 0; i < 20; i++) {
      edit(`b${i}`);
      await wait(500);
    }
    expect(sent()).toEqual(["b19"]);
    expect(Date.now()).toBe(10_000);
  });

  it("sends nothing when an undo returns to the saved content", async () => {
    edit("b");
    edit("a");
    await wait(60_000);

    expect(calls).toHaveLength(0);
    expect(saver.status(1)).toBe("saved");
  });

  it("does not send during a drag, and sends when it ends", async () => {
    edit("b", { dragging: true });
    await wait(30_000);
    expect(calls).toHaveLength(0);

    edit("b");
    await settled();
    await wait(0);
    expect(sent()).toEqual(["b"]);
  });

  it("sends at once on leaving, even during a drag", () => {
    edit("b", { dragging: true });
    saver.flush(1);

    expect(sent()).toEqual(["b"]);
    expect(store.get(1)).toBe("b");
  });

  it("keeps one save at a time, with the latest content next", async () => {
    edit("b");
    await wait(1000);
    edit("c");
    edit("d");
    await wait(20_000);
    expect(sent()).toEqual(["b"]);

    await calls[0].ok();
    await wait(0);
    expect(sent()).toEqual(["b", "d"]);
  });

  it("does not let an older response mark newer content as saved", async () => {
    edit("b");
    await wait(1000);
    edit("c");
    saver.flush(1);
    await calls[0].ok();

    expect(saver.status(1)).toBe("saving");
    expect(store.get(1)).toBe("c");
    expect(sent()).toEqual(["b", "c"]);
  });

  it("sends a return to the old content that happens during a save", async () => {
    edit("b");
    await wait(1000);
    edit("a");
    await calls[0].ok();
    await wait(1000);

    expect(sent()).toEqual(["b", "a"]);
  });

  it("retries a failure with growing delay and keeps the content", async () => {
    edit("b");
    await wait(1000);
    await calls[0].fail(new Error("down"));
    expect(saver.status(1)).toBe("failed");
    expect(saver.failure(1)).toBe("down");
    expect(saver.hasUnsaved()).toBe(true);
    expect(store.get(1)).toBe("b");

    await wait(1999);
    expect(calls).toHaveLength(1);
    await wait(1);
    expect(calls).toHaveLength(2);
    await calls[1].fail(new Error("down"));
    await wait(3999);
    expect(calls).toHaveLength(2);
    await wait(1);
    await calls[2].ok();
    expect(saver.status(1)).toBe("saved");
    expect(saver.failure(1)).toBeNull();
    expect(store.size).toBe(0);
  });

  it("retries on the next change, on Save and when back online", async () => {
    edit("b");
    await wait(1000);
    await calls[0].fail(new Error("down"));
    edit("c");
    await wait(1000);
    expect(sent()).toEqual(["b", "c"]);

    await calls[1].fail(new Error("down"));
    saver.save(1).catch(() => {});
    expect(calls).toHaveLength(3);

    await calls[2].fail(new Error("down"));
    saver.retry();
    expect(calls).toHaveLength(4);
  });

  it("re-sends the old content if a failed request may have stored the new one", async () => {
    edit("b");
    await wait(1000);
    await calls[0].fail(new Error("connection lost"));
    edit("a");
    await wait(1000);

    expect(sent()).toEqual(["b", "a"]);
  });

  it("does not retry an error that cannot succeed", async () => {
    edit("b");
    await wait(1000);
    await calls[0].fail(new Permanent("Forbidden"));
    saver.retry();
    await wait(600_000);
    edit("b", { dragging: true });
    edit("b");
    await wait(0);

    expect(calls).toHaveLength(1);
    expect(saver.status(1)).toBe("failed");
    expect(saver.failure(1)).toBe("Forbidden");
    // A different graph content is worth one try.
    edit("c");
    await wait(1000);
    expect(calls).toHaveLength(2);
  });

  it("is saved again, and shows the saved graph, when a refused edit is undone", async () => {
    edit("b");
    await wait(1000);
    await calls[0].fail(new Permanent("Too large"));
    edit("a");

    expect(saver.status(1)).toBe("saved");
    expect(store.size).toBe(0);
  });

  it("keeps the workspace the graph was opened in", async () => {
    edit("b", { workspaceId: 99 });
    saver.flush(1);
    await calls[0].fail(new Error("down"));
    await wait(2000);

    expect(calls.map((call) => call.request.workspaceId)).toEqual([10, 10]);
  });

  it("resolves save() only once the content of that moment is stored", async () => {
    edit("b");
    await wait(1000);
    edit("c");
    const done = vi.fn();
    void saver.save(1).then(done);
    await calls[0].ok();
    expect(done).not.toHaveBeenCalled();
    await calls[1].ok();
    expect(done).toHaveBeenCalled();
  });

  it("rejects save() when it fails", async () => {
    edit("b");
    const outcome = expect(saver.save(1)).rejects.toThrow("down");
    await calls[0].fail(new Error("down"));
    await outcome;
  });

  it("marks only a requested save for a refetch", async () => {
    edit("b");
    await wait(1000);
    await calls[0].ok();
    edit("c");
    void saver.save(1, { refetch: true });
    await calls[1].ok();

    expect(onSaved.mock.calls.map(([, info]) => info.refetch)).toEqual([false, true]);
  });

  describe("replace (Clear Nodes)", () => {
    const clear = () => saver.replace(1, { state: "empty", key: "empty" }, 10);

    it("drops the pending autosave and sends the replacement", async () => {
      edit("b");
      const done = clear();
      await wait(0);
      expect(sent()).toEqual(["empty"]);
      await calls[0].ok();
      await done;

      expect(onSaved).toHaveBeenCalledWith("empty", expect.objectContaining({ replacesCanvas: true }));
      await wait(60_000);
      expect(calls).toHaveLength(1);
    });

    it("waits for a running save, and saves the undo afterwards", async () => {
      edit("b");
      await wait(1000);
      edit("c");
      const done = clear();
      await wait(60_000);
      expect(sent()).toEqual(["b"]);
      await calls[0].ok();
      expect(sent()).toEqual(["b", "empty"]);
      await calls[1].ok();
      await done;

      edit("empty", { savedKey: "empty" });
      edit("c", { savedKey: "empty" });
      await wait(1000);
      expect(sent()).toEqual(["b", "empty", "c"]);
    });

    it("keeps the pending edits when it fails", async () => {
      edit("b");
      const outcome = expect(clear()).rejects.toThrow("down");
      await wait(0);
      await calls[0].fail(new Error("down"));
      await outcome;
      expect(onSaved).not.toHaveBeenCalled();

      await wait(1000);
      expect(sent()).toEqual(["empty", "b"]);
    });
  });

  describe("deletion", () => {
    it("drops pending saves and retries", async () => {
      edit("b");
      await wait(1000);
      await calls[0].fail(new Error("down"));
      const pending = saver.suspend([1]);
      expect(saver.status(1)).toBeNull();
      saver.flush(1);
      saver.retry();
      await wait(60_000);
      pending.discard();
      await wait(60_000);

      expect(calls).toHaveLength(1);
      expect(saver.hasUnsaved()).toBe(false);
      expect(store.size).toBe(0);
    });

    it("ignores the failure of a save that was running", async () => {
      edit("b");
      await wait(1000);
      saver.suspend([1]).discard();
      await calls[0].fail(new Error("not found"));
      await wait(60_000);

      expect(calls).toHaveLength(1);
      expect(saver.status(1)).toBeNull();
    });

    it("saves after all when the delete fails", () => {
      edit("b");
      const pending = saver.suspend([1]);
      saver.flush(1);
      expect(calls).toHaveLength(0);
      pending.resume();

      expect(sent()).toEqual(["b"]);
    });
  });

  describe("session", () => {
    it("stops everything on reset", async () => {
      edit("b");
      await wait(1000);
      await calls[0].fail(new Error("down"));
      const outcome = expect(saver.save(1)).rejects.toThrow("Signed out");
      user = null;
      saver.reset();
      await outcome;
      await wait(600_000);
      saver.retry();

      expect(calls).toHaveLength(2);
      expect(saver.hasUnsaved()).toBe(false);
      expect(store.size).toBe(0);
    });

    it("never sends one user's edits as another", async () => {
      edit("b");
      user = "u2";
      await wait(60_000);
      saver.flush(1);

      expect(calls).toHaveLength(0);
      expect(saver.hasUnsaved()).toBe(false);
    });
  });

  it("forgets a missing graph only once its workspace no longer has it", async () => {
    edit("b");
    saver.flush(1);
    await calls[0].fail(new Gone("the graph no longer exists"));

    saver.forgetMissing(10, new Set([1]));
    saver.forgetMissing(20, new Set());
    expect(saver.hasUnsaved()).toBe(true);
    expect(saver.hasFailureElsewhere(2)).toBe(true);

    saver.forgetMissing(10, new Set());
    expect(saver.hasUnsaved()).toBe(false);
    expect(saver.hasFailureElsewhere(2)).toBe(false);
    expect(store.size).toBe(0);
  });

  it("keeps a graph absent from the workspace after any other failure", async () => {
    edit("b");
    saver.flush(1);
    await calls[0].fail(new Permanent("Forbidden"));
    saver.forgetMissing(10, new Set());

    expect(saver.hasUnsaved()).toBe(true);
  });

  it("reports a failure of a graph other than the one shown", async () => {
    edit("b");
    saver.flush(1);
    await calls[0].fail(new Error("down"));

    expect(saver.hasFailureElsewhere(2)).toBe(true);
    expect(saver.hasFailureElsewhere(1)).toBe(false);
  });
});
