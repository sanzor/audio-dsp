import { describe, it, expect } from "vitest";
import type { Edge, Node } from "reactflow";
import { buildRuntimeGraph } from "./buildRuntimeGraph";
import { inHandleId, outHandleId } from "./portHandles";

function node(id: number, nodeType: "source" | "sink" | "default", transformId: number | null = null): Node {
  return { id: String(id), position: { x: 0, y: 0 }, data: { nodeType, transformId, params: {} } };
}

function edge(id: number, source: number, target: number, sourceHandle?: string, targetHandle?: string): Edge {
  return { id: String(id), source: String(source), target: String(target), sourceHandle, targetHandle };
}

describe("buildRuntimeGraph", () => {
  const nodes = [node(1, "source"), node(2, "default", 20), node(3, "default", 21), node(4, "sink")];

  it("keeps the real port ids of transform-to-transform edges", () => {
    const graph = buildRuntimeGraph(1, nodes, [edge(10, 2, 3, outHandleId(203), inHandleId(202))]);
    expect(graph?.edges.get(10)).toMatchObject({ fromNodeId: 2, toNodeId: 3, fromPortId: 203, toPortId: 202 });
  });

  it("turns Source edges into raw-input edges that carry their target port", () => {
    const graph = buildRuntimeGraph(1, nodes, [
      edge(11, 1, 2, undefined, inHandleId(201)),
      edge(12, 1, 3, undefined, inHandleId(202)),
    ]);
    expect(graph?.rawInputEdges).toEqual([
      { id: 11, toNodeId: 2, toPortId: 201 },
      { id: 12, toNodeId: 3, toPortId: 202 },
    ]);
    expect(graph?.edges.size).toBe(0);
  });

  it("drops edges into the Sink", () => {
    const graph = buildRuntimeGraph(1, nodes, [edge(13, 3, 4, outHandleId(212), undefined)]);
    expect(graph?.edges.size).toBe(0);
    expect(graph?.rawInputEdges).toEqual([]);
  });

  it("marks an edge with no port handle as having no usable port instead of defaulting to port 0", () => {
    const graph = buildRuntimeGraph(1, nodes, [edge(14, 2, 3)]);
    expect(graph?.edges.get(14)).toMatchObject({ fromPortId: -1, toPortId: -1 });
  });

  it("returns null when there are no transform nodes", () => {
    expect(buildRuntimeGraph(1, [node(1, "source"), node(4, "sink")], [])).toBeNull();
  });
});
