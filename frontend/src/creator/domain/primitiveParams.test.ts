import { describe, expect, it } from "vitest";
import { parseTransformMetadata } from "@/shared/catalog/TransformService";
import { primitiveParamKey, seedParamValues } from "./primitiveParams";

const { params } = parseTransformMetadata(
  JSON.stringify({
    params: [
      { name: "mix", order: 1, default: 0.5 },
      { name: "drive", order: 0, default: 2 },
    ],
  }),
);
const key = primitiveParamKey(1, params);

describe("seedParamValues", () => {
  it("uses the defaults in param_order when the panel has no values", () => {
    expect(seedParamValues(1, params, [], null)).toEqual([2, 0.5]);
  });

  it("prefers the panel's current values for the same params", () => {
    expect(seedParamValues(1, params, [3, 0.1], key)).toEqual([3, 0.1]);
  });

  it("ignores values belonging to another transform or an older param layout", () => {
    expect(seedParamValues(2, params, [3, 0.1], key)).toEqual([2, 0.5]);
    const changed = params.map((p) => ({ ...p, default_value: 1 }));
    expect(seedParamValues(1, changed, [3, 0.1], key)).toEqual([1, 1]);
  });

  it("never returns a sparse array", () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(seedParamValues(1, params, [, 0.1] as number[], key)).toEqual([2, 0.1]);
  });
});
