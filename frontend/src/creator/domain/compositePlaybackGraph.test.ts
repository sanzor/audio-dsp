import { describe, expect, it } from "vitest";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { CompositeEdge } from "@/shared/domain/Transform/CompositeGraphDefinition";
import { compileCompositePlaybackGraph, type CompositePlaybackNode } from "./compositePlaybackGraph";

function definition(id: number, inputs: string[]): TransformDefinition {
  return {
    transform_id: id,
    name: `t${id}`,
    kind: "primitive",
    params: [],
    ports: inputs.map((name, i) => ({
      port_id: i,
      name,
      direction: "input" as const,
      port_order: i,
      kind: "program" as const,
      cardinality: "single" as const,
    })),
  };
}

const GAIN = 1;
const MIXER = 2;
const definitions = new Map([
  [GAIN, definition(GAIN, ["In"])],
  [MIXER, definition(MIXER, ["In A", "In B"])],
]);

const input: CompositePlaybackNode = { node_id: 1, node_kind: "input" };
const output: CompositePlaybackNode = { node_id: 9, node_kind: "output" };
const leaf = (node_id: number, transform_id: number): CompositePlaybackNode => ({ node_id, node_kind: "leaf", transform_id });
const edge = (from_node_id: number, to_node_id: number, to_port = "In"): CompositeEdge => ({
  from_node_id,
  from_port: "Out",
  to_node_id,
  to_port,
});

function compile(nodes: CompositePlaybackNode[], edges: CompositeEdge[]) {
  const result = compileCompositePlaybackGraph(nodes, edges, definitions);
  if (!result.ok) throw new Error(result.reason);
  return new Map(result.graph.executionOrder.map((n) => [n.nodeId, n]));
}

describe("compileCompositePlaybackGraph", () => {
  it("feeds raw input to the wired port of a two-input mixer", () => {
    const nodes = compile(
      [input, leaf(2, GAIN), leaf(3, MIXER), output],
      [edge(1, 3, "In A"), edge(1, 2), edge(2, 3, "In B"), edge(3, 9)],
    );
    expect(nodes.get(3)!.inputs).toEqual([[{ kind: "raw" }], [{ kind: "buffer", bufferIndex: 0 }]]);
    expect(nodes.get(2)!.inputs).toEqual([[{ kind: "raw" }]]);
    expect(nodes.get(2)!.writesToOutput).toBe(false);
    expect(nodes.get(3)!.writesToOutput).toBe(true);
  });

  it("does not send an unwired leaf to output or feed it input", () => {
    const nodes = compile([input, leaf(2, GAIN), leaf(3, GAIN), output], [edge(1, 2), edge(2, 9)]);
    expect(nodes.get(3)!.inputs).toEqual([[]]);
    expect(nodes.get(3)!.writesToOutput).toBe(false);
  });

  it("runs a simple Input -> A -> Output chain", () => {
    const nodes = compile([input, leaf(2, GAIN), output], [edge(1, 2), edge(2, 9)]);
    expect(nodes.get(2)!.inputs).toEqual([[{ kind: "raw" }]]);
    expect(nodes.get(2)!.writesToOutput).toBe(true);
  });

  it("writes a leaf that feeds both Output and another leaf", () => {
    const nodes = compile([input, leaf(2, GAIN), leaf(3, GAIN), output], [edge(1, 2), edge(2, 3), edge(2, 9)]);
    expect(nodes.get(2)!.writesToOutput).toBe(true);
    expect(nodes.get(3)!.writesToOutput).toBe(false);
  });

  it("is silent for a leaf wired to Output but not reachable from Input", () => {
    const nodes = compile([input, leaf(2, GAIN), output], [edge(2, 9)]);
    expect(nodes.get(2)!.writesToOutput).toBe(false);
  });

  it("starts a node from the values set for it, and others from the defaults", () => {
    const withParam = new Map([
      [
        GAIN,
        {
          ...definition(GAIN, ["In"]),
          params: [{ param_id: 1, name: "gain", param_order: 0, default_value: 1, min_value: 0, max_value: 2 }],
        },
      ],
    ]);
    const result = compileCompositePlaybackGraph(
      [input, leaf(2, GAIN), leaf(3, GAIN), output],
      [edge(1, 2), edge(2, 3), edge(3, 9)],
      withParam,
      new Map([[3, [0.25]]]),
    );
    if (!result.ok) throw new Error(result.reason);
    expect(new Map(result.graph.executionOrder.map((n) => [n.nodeId, n.params]))).toEqual(
      new Map([[2, [1]], [3, [0.25]]]),
    );
  });
});
