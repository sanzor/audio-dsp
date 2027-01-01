import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { publishTransformOptions } from "./mutations";
import { compositeAutosaver } from "@/creator/state/compositeAutosave";
import { apiPublishTransform, apiSaveTransform, type PublishDraftResponse } from "@/creator/api/TransformDraftsService";

vi.mock("@/creator/api/TransformDraftsService", () => ({
  apiPublishTransform: vi.fn(),
  apiSaveTransform: vi.fn(),
}));

const response = (transformId: number): PublishDraftResponse => ({
  transform_id: transformId,
  name: "gain",
  kind: "primitive",
  version: 1,
});

// useMutation is a MutationObserver that gets setOptions on every render, which
// is what happens here when another transform is selected.
describe.each(["primitive", "composite"] as const)("publishing a %s, then selecting another transform", (kind) => {
  function start() {
    let resolve!: (value: PublishDraftResponse) => void;
    let reject!: (error: Error) => void;
    vi.mocked(apiPublishTransform).mockReturnValue(
      new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      })
    );
    const qc = new QueryClient();
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    const observer = new MutationObserver(qc, publishTransformOptions(qc, 1));
    const unsubscribe = observer.subscribe(() => {});
    const done = observer.mutate({ kind });
    const select = () => observer.setOptions(publishTransformOptions(qc, 2));
    return { observer, select, resolve, reject, done, invalidate, end: () => (unsubscribe(), qc.clear()) };
  }

  it("keeps a late success off the new selection and refreshes the published one", async () => {
    const { observer, select, resolve, done, invalidate, end } = start();
    await Promise.resolve();
    select();
    resolve(response(1));
    await done;
    expect(observer.getCurrentResult()).toMatchObject({ status: "idle", data: undefined });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["transform", 1] });
    end();
  });

  it("keeps a late failure off the new selection", async () => {
    const { observer, select, reject, done, end } = start();
    await Promise.resolve();
    select();
    reject(new Error("refused"));
    await expect(done).rejects.toThrow("refused");
    expect(observer.getCurrentResult()).toMatchObject({ status: "idle", error: null });
    end();
  });

  it("clears a shown result", async () => {
    const { observer, select, resolve, done, end } = start();
    resolve(response(1));
    await done;
    expect(observer.getCurrentResult().data?.transform_id).toBe(1);
    select();
    expect(observer.getCurrentResult().data).toBeUndefined();
    end();
  });
});

describe("publishing a composite with unsaved edits", () => {
  const draft = { graph_definition: { nodes: [], edges: [] }, revision: 1 };

  it("saves them first, and publishes nothing if that fails", async () => {
    const calls: string[] = [];
    vi.mocked(apiSaveTransform).mockImplementation(async () => {
      calls.push("save");
      throw new Error("offline");
    });
    vi.mocked(apiPublishTransform).mockImplementation(async () => {
      calls.push("publish");
      return response(3);
    });
    const qc = new QueryClient();
    compositeAutosaver.update(3, draft, "1");

    const run = () => new MutationObserver(qc, publishTransformOptions(qc, 3)).mutate({ kind: "composite" });
    await expect(run()).rejects.toThrow("offline");
    expect(calls).toEqual(["save"]);

    vi.mocked(apiSaveTransform).mockImplementation(async () => {
      calls.push("save");
      return { transform_id: 3 } as Awaited<ReturnType<typeof apiSaveTransform>>;
    });
    await run();
    expect(calls).toEqual(["save", "save", "publish"]);
    compositeAutosaver.reset();
    qc.clear();
  });
});
