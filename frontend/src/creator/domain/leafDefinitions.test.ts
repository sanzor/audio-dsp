import { describe, expect, it } from "vitest";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { TransformDraftDefinition } from "./TransformDraftDefinition";
import { draftLeafDefinitions, mergeLeafDefinitions, splitBinarySources } from "./leafDefinitions";

const metadata = JSON.stringify({
  name: "Gain",
  ports: [{ name: "in", direction: "input", order: 0, kind: "program", cardinality: "single" }],
  params: [{ name: "gain", order: 0, default: 1 }],
});

function draft(over: Partial<TransformDraftDefinition>): TransformDraftDefinition {
  return {
    transform_id: 1,
    source_code: "",
    metadata_json: metadata,
    name: "Gain",
    description: null,
    kind: "primitive",
    has_binary: true,
    ...over,
  };
}

function published(id: number, name: string): TransformDefinition {
  return { transform_id: id, name, kind: "primitive", ports: [], params: [] };
}

describe("draftLeafDefinitions", () => {
  it("parses ports/params of saved primitive drafts with a binary", () => {
    const defs = draftLeafDefinitions([draft({})], new Set());
    expect(defs.get(1)?.ports.map((p) => p.name)).toEqual(["in"]);
    expect(defs.get(1)?.params[0].default_value).toBe(1);
  });

  it("skips composites, drafts without a binary, and drafts without metadata", () => {
    const defs = draftLeafDefinitions([
      draft({ transform_id: 2, kind: "composite" }),
      draft({ transform_id: 3, has_binary: false }),
      draft({ transform_id: 4, metadata_json: null }),
    ], new Set());
    expect(defs.size).toBe(0);
  });

  it("skips published transforms, and everything while that is unknown", () => {
    const drafts = [draft({ transform_id: 1 }), draft({ transform_id: 2 })];
    expect([...draftLeafDefinitions(drafts, new Set([1])).keys()]).toEqual([2]);
    expect(draftLeafDefinitions(drafts, undefined).size).toBe(0);
  });
});

describe("mergeLeafDefinitions", () => {
  it("keeps the published version and adds never-published drafts", () => {
    const merged = mergeLeafDefinitions(
      new Map([[1, published(1, "released")]]),
      draftLeafDefinitions([draft({ transform_id: 1 }), draft({ transform_id: 2 })], new Set([1]))
    );
    expect(merged.get(1)?.name).toBe("released");
    expect(merged.get(1)?.ports).toHaveLength(0);
    expect(merged.get(2)?.ports).toHaveLength(1);
  });
});

describe("splitBinarySources", () => {
  it("routes draft leaves to the draft endpoint and the rest to published", () => {
    const draftDefs = draftLeafDefinitions([draft({ transform_id: 1 })], new Set([2]));
    expect(splitBinarySources([1, 2, 2, 1], draftDefs)).toEqual({ draftIds: [1], publishedIds: [2] });
  });
});
