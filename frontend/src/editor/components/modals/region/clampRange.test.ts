import { describe, expect, it } from "vitest";
import { clampRange } from "./clampRange";

describe("clampRange", () => {
  it.each([
    [[2, 5], [2, 5]],
    [[8, 15], [8, 10]],
    [[12, 17], [10, 10]],
    [[-1, 100], [0, 10]],
  ] as [[number, number], [number, number]][])("clamps %j to a 10 s track", (range, expected) => {
    expect(clampRange(range, 10)).toEqual(expected);
  });
});
