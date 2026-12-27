import { describe, it, expect } from "vitest";
import { autoCompileStep } from "./autoCompileStep";
import { savedGraphToFlow } from "@/editor/audio/pipeline/savedGraphToFlow";
import type { Graph } from "@/editor/domain/Graph/Graph";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

// Node ids are per graph, so two graphs commonly share them.
const graph = (id: number, transformId: number | null) => ({
  id,
  nodes: transformId == null ? [] : [{ id: -3, nodeType: "default", transformId, position: { x: 0, y: 0 }, params: {} }],
  edges: [],
}) as unknown as Graph;

const definitions = new Map([[1, {}], [2, {}]]) as unknown as Map<number, TransformDefinition>;
const graphA = graph(60, 1);
const graphB = graph(61, 2);
const canvas = (g: Graph) => savedGraphToFlow(g, new Map());

const step = (current: Graph, shown: Graph) =>
  autoCompileStep({ graphId: current.id, canvasGraphId: shown.id, graph: current, definitions, ...canvas(shown) });

describe("autoCompileStep", () => {
  it("waits while the canvas still holds the previous graph, even with identical node ids", () => {
    expect(step(graphB, graphA)).toBe("wait");
    expect(step(graphA, graphB)).toBe("wait");
  });

  it("compiles once the canvas holds the current graph", () => {
    expect(step(graphB, graphB)).toBe("compile");
  });

  it("has nothing to compile for a graph without transforms", () => {
    expect(step(graph(62, null), graph(62, null))).toBe("nothing");
  });
});
