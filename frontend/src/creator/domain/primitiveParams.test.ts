import { describe, expect, it } from "vitest";
import { parseTransformMetadata } from "@/shared/catalog/TransformService";
import { compositeParamKey, primitiveParamKey, seedParamValues } from "./primitiveParams";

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
  it("uses the defaults in param_order when nothing was set", () => {
    expect(seedParamValues(params, undefined)).toEqual([2, 0.5]);
  });

  it("prefers the values set this session", () => {
    expect(seedParamValues(params, [3, 0.1])).toEqual([3, 0.1]);
  });

  it("never returns a sparse array", () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(seedParamValues(params, [, 0.1] as number[])).toEqual([2, 0.1]);
  });
});

describe("param keys", () => {
  it("differ per transform, param layout and composite node", () => {
    const changed = params.map((p) => ({ ...p, default_value: 1 }));
    expect(primitiveParamKey(2, params)).not.toBe(key);
    expect(primitiveParamKey(1, changed)).not.toBe(key);
    expect(compositeParamKey(9, 2, 1, params)).not.toBe(compositeParamKey(9, 3, 1, params));
    expect(compositeParamKey(9, 2, 1, params)).not.toBe(key);
  });
});
