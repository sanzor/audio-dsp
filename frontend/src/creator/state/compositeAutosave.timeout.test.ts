// Saves that get no answer, through the real service and HTTP client: only
// fetch is replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compositeAutosaver, SEND_TIMEOUT_MS } from "./compositeAutosave";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";
import { useCreatorStore } from "./CreatorStore";
import { IDLE_MS, RETRY_MS } from "@/creator/domain/draftAutosaver";

const canvas = () => useCompositeCanvasStore.getState();
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const addInput = () => canvas().addIoNode("input", { x: 0, y: 0 });

let sent: { nodes: number; answer: () => Promise<unknown> }[];

beforeEach(() => {
  vi.useFakeTimers();
  compositeAutosaver.reset();
  canvas().reset();
  sent = [];
  // Never answers by itself, and rejects when aborted, as fetch does.
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
          sent.push({
            nodes: JSON.parse(init.body as string).graph_definition.nodes.length,
            answer: () => {
              resolve({ ok: true, status: 200, json: async () => ({ transform_id: 1 }) });
              return pass(0);
            },
          });
        }),
    ),
  );
  useCreatorStore.setState({ selectedTransformId: 1, editingTransformMetadata: null });
  canvas().beginEditingCompositeGraph(1, undefined, new Map());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a composite save that never answers", () => {
  it("fails after the timeout, is retried, and newer content then goes out", async () => {
    addInput();
    await pass(IDLE_MS);
    addInput();
    await pass(SEND_TIMEOUT_MS - 1);
    expect(sent).toHaveLength(1);
    expect(compositeAutosaver.status(1)).toBe("saving");
    await pass(1);
    // The change made while it hung is due, so it goes out at once.
    expect(sent.map((s) => s.nodes)).toEqual([1, 2]);
    await sent[1].answer();
    expect(compositeAutosaver.status(1)).toBe("saved");
    expect(canvas().isDirty()).toBe(false);
  });

  it("is retried with the usual delay when nothing changed", async () => {
    addInput();
    await pass(IDLE_MS + SEND_TIMEOUT_MS);
    expect(compositeAutosaver.status(1)).toBe("failed");
    await pass(RETRY_MS[0]);
    expect(sent).toHaveLength(2);
  });

  it("ends a waiting Publish with an error when the save keeps hanging", async () => {
    addInput();
    await pass(IDLE_MS);
    const publish = vi.fn(async () => "published");
    const outcome = compositeAutosaver.saveThen(1, publish).catch((error: Error) => error.message);
    await pass(SEND_TIMEOUT_MS * 2);
    expect(await outcome).toBe("Saving got no answer from the server.");
    expect(publish).not.toHaveBeenCalled();
    // The barrier is gone: saving goes on.
    await pass(RETRY_MS[1]);
    expect(sent).toHaveLength(3);
  });

  it("lets a waiting Publish go on when the next attempt answers", async () => {
    addInput();
    await pass(IDLE_MS);
    const publish = vi.fn(async () => "published");
    const outcome = compositeAutosaver.saveThen(1, publish);
    await pass(SEND_TIMEOUT_MS);
    await sent[1].answer();
    await expect(outcome).resolves.toBe("published");
  });
});
