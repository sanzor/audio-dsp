import { beforeEach, describe, expect, it } from "vitest";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { missingBinaries, useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

const V1 = new Uint8Array([1]);
const V2 = new Uint8Array([2]);

function definition(version?: number): TransformDefinition {
  return { transform_id: 7, name: `Gain ${version}`, kind: "primitive", ports: [], params: [], version };
}

function missing() {
  const { binaries, versions } = useWasmBinaryStore.getState();
  return missingBinaries([7, 7], useTransformStore.getState().definitions, binaries, versions);
}

const current = () => useWasmBinaryStore.getState().getBinary(7);
const upsert = (version: number) => useTransformStore.getState().upsertDefinition(definition(version));
const store = (bytes: Uint8Array, version: number) => useWasmBinaryStore.getState().setBinary(7, bytes, version);

beforeEach(() => {
  useTransformStore.getState().clear();
  useWasmBinaryStore.getState().clear();
});

describe("transform binaries by version", () => {
  it("asks for nothing until the definition says which version", () => {
    expect(missing()).toEqual([]);
    upsert(1);
    expect(missing()).toEqual([{ id: 7, version: 1 }]);
  });

  it("drops the old binary as soon as a republished definition arrives", () => {
    upsert(1);
    store(V1, 1);
    expect(current()).toBe(V1);
    expect(missing()).toEqual([]);

    upsert(2);
    expect(current()).toBeNull();
    expect(useWasmBinaryStore.getState().isReady(7)).toBe(false);
    expect(missing()).toEqual([{ id: 7, version: 2 }]);

    store(V2, 2);
    expect(current()).toBe(V2);
    expect(useWasmBinaryStore.getState().isReady(7)).toBe(true);
    expect(missing()).toEqual([]);
  });

  it("caches a late response for an older version without showing it", () => {
    upsert(2);
    store(V1, 1);
    expect(current()).toBeNull();
    store(V2, 2);
    store(V1, 1);
    expect(current()).toBe(V2);
  });

  it("keeps the newer definition when an older one arrives", () => {
    upsert(2);
    store(V2, 2);
    upsert(1);
    useTransformStore.getState().upsertDefinitions([definition(1)]);
    expect(useTransformStore.getState().definitions.get(7)?.version).toBe(2);
    expect(current()).toBe(V2);
  });

  it("puts the version in the query key", () => {
    expect(QUERY_KEYS.transforms.wasmBatch([{ id: 7, version: 1 }])).not.toEqual(
      QUERY_KEYS.transforms.wasmBatch([{ id: 7, version: 2 }]),
    );
    expect(QUERY_KEYS.transforms.byId(7, 1)).not.toEqual(QUERY_KEYS.transforms.byId(7, 2));
  });
});
