import { describe, expect, it } from "vitest";
import { draftToDefinition } from "./draftToDefinition";

describe("draftToDefinition", () => {
  it("keeps kind and tolerates null source/metadata for a new draft", () => {
    const d = draftToDefinition({
      transform_id: 7, source_code: null, metadata_json: null, name: null,
      description: null, kind: "composite", has_binary: false,
    });
    expect(d.kind).toBe("composite");
    expect(d.source_code).toBeUndefined();
    expect(d.ports).toEqual([]);
    expect(d.name).toBe("Transform 7");
  });

  it("parses ports and params from metadata_json", () => {
    const d = draftToDefinition({
      transform_id: 1, source_code: "x", name: "Gain", description: null, kind: "primitive", has_binary: true,
      metadata_json: JSON.stringify({
        ports: [{ name: "in", direction: "input", order: 0, kind: "program", cardinality: "single" }],
        params: [{ name: "g", order: 0, default: 1 }],
      }),
    });
    expect(d.ports[0].name).toBe("in");
    expect(d.params[0].name).toBe("g");
  });

  it("reads a composite draft's raw graph from metadata_json", () => {
    const graph = { nodes: [{ node_id: 1, node_kind: "input" }], edges: [] };
    const d = draftToDefinition({
      transform_id: 2, source_code: null, name: "c", description: null, kind: "composite", has_binary: false,
      metadata_json: JSON.stringify(graph),
    });
    expect(d.graph_definition?.nodes).toHaveLength(1);
  });
});
