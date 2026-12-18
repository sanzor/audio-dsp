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
    const defs = draftLeafDefinitions([draft({})]);
    expect(defs.get(1)?.ports.map((p) => p.name)).toEqual(["in"]);
    expect(defs.get(1)?.params[0].default_value).toBe(1);
  });

  it("skips composites, drafts without a binary, and drafts without metadata", () => {
    const defs = draftLeafDefinitions([
      draft({ transform_id: 2, kind: "composite" }),
      draft({ transform_id: 3, has_binary: false }),
      draft({ transform_id: 4, metadata_json: null }),
    ]);
    expect(defs.size).toBe(0);
  });
});

describe("mergeLeafDefinitions", () => {
  it("lets the draft win for own ids and keeps others published", () => {
    const merged = mergeLeafDefinitions(
      new Map([
        [1, published(1, "old")],
        [9, published(9, "other")],
      ]),
      draftLeafDefinitions([draft({})])
    );
    expect(merged.get(1)?.ports).toHaveLength(1);
    expect(merged.get(9)?.name).toBe("other");
  });
});

describe("splitBinarySources", () => {
  it("routes draft leaves to the draft endpoint and the rest to published", () => {
    const draftDefs = draftLeafDefinitions([draft({ transform_id: 1 })]);
    expect(splitBinarySources([1, 2, 2, 1], draftDefs)).toEqual({ draftIds: [1], publishedIds: [2] });
  });
});
