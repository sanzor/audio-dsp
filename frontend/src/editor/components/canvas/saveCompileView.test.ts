import { describe, expect, it } from "vitest";
import { saveCompileView } from "./saveCompileView";

describe("saveCompileView", () => {
  it("shows the wait, then the failure, and nothing otherwise", () => {
    expect(saveCompileView(true, true, null).saveCompileState).toBe("waiting");
    expect(saveCompileView(false, false, "boom")).toEqual({ saveCompileState: "error", saveCompileMessage: "boom" });
    expect(saveCompileView(false, false, null).saveCompileState).toBe("hidden");
    // A wait that no save asked for is the toolbar's to show.
    expect(saveCompileView(false, true, null).saveCompileState).toBe("hidden");
  });
});
