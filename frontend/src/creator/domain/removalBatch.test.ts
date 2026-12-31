import { describe, expect, it, vi } from "vitest";
import { createRemovalBatch } from "./removalBatch";

describe("createRemovalBatch", () => {
  it("joins the synchronous wire and node callbacks into one removal", async () => {
    const remove = vi.fn();
    const queue = createRemovalBatch(remove);
    queue([], ["a"]);
    queue([1, 2], []);
    await Promise.resolve();
    expect(remove.mock.calls).toEqual([[[1, 2], ["a"]]]);
    queue([3], []);
    await Promise.resolve();
    expect(remove).toHaveBeenLastCalledWith([3], []);
  });

  it("does nothing for an empty removal", async () => {
    const remove = vi.fn();
    createRemovalBatch(remove)([], []);
    await Promise.resolve();
    expect(remove).not.toHaveBeenCalled();
  });
});
