import { describe, expect, it } from "vitest";
import { splitByOwnership, transformAccess } from "./transformOwnership";

describe("transformAccess", () => {
  it("matches the owner across number and string ids", () => {
    expect(transformAccess(7, "7")).toBe("owner");
    expect(transformAccess(7, 7)).toBe("owner");
    expect(transformAccess(7, "8")).toBe("other");
  });

  it("is unknown until both ids are known", () => {
    expect(transformAccess(undefined, "7")).toBe("unknown");
    expect(transformAccess(7, undefined)).toBe("unknown");
  });
});

describe("splitByOwnership", () => {
  it("separates own transforms from others', keeping order", () => {
    const rows = [{ owner_user_id: 2 }, { owner_user_id: 1 }, { owner_user_id: 3 }];
    expect(splitByOwnership(rows, "1")).toEqual({
      mine: [{ owner_user_id: 1 }],
      others: [{ owner_user_id: 2 }, { owner_user_id: 3 }],
    });
  });
});
