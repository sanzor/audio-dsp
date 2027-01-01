// A composite publish that gets no answer, through the real service and HTTP
// client: only fetch is replaced.
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PUBLISH_TIMEOUT_MS, publishTransformOptions } from "./mutations";
import { compositeAutosaver } from "@/creator/state/compositeAutosave";
import { MAX_MS } from "@/creator/domain/draftAutosaver";

afterEach(() => {
  compositeAutosaver.reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a composite publish that never answers", () => {
  it("ends with an error, refreshes what is published, and saving goes on", async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        const action = url.split("/").pop()!;
        sent.push(action);
        if (action === "save") {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ transform_id: 5 }) });
        }
        // Never answers, and rejects when aborted, as fetch does.
        return new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        });
      }),
    );
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const observer = new MutationObserver(qc, publishTransformOptions(qc, 5));
    const done = observer.mutate({ kind: "composite" }).catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(0);

    compositeAutosaver.update(5, { revision: 1, graph_definition: { nodes: [], edges: [] } }, "1");
    await vi.advanceTimersByTimeAsync(MAX_MS);
    expect(sent).toEqual(["publish"]);

    await vi.advanceTimersByTimeAsync(PUBLISH_TIMEOUT_MS - MAX_MS);
    expect(await done).toBe(
      "Publishing got no answer from the server. It may still have been published: check the version before trying again.",
    );
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transform", 5] });
    expect(sent).toEqual(["publish", "save"]);
    expect(compositeAutosaver.status(5)).toBe("saved");
    qc.clear();
  });
});
