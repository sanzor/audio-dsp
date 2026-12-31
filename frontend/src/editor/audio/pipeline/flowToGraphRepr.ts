import type { Edge, Node } from "reactflow";
import { parsePortHandle } from "./portHandles";

// The canvas as Save persists it (the inverse of savedGraphToFlow). Selection,
// drag state and measured sizes are not part of it.
export function flowToGraphRepr(nodes: Node[], edges: Edge[]) {
  let nextTempId = -1;
  const normalizedNodeIds = new Map<string, number>();
  const normalizedEdgeIds = new Map<string, number>();
  const normalizeId = (rawId: string, cache: Map<string, number>) => {
    const numericId = Number(rawId);
    if (!Number.isNaN(numericId)) {
      return numericId;
    }
    const existing = cache.get(rawId);
    if (existing != null) {
      return existing;
    }
    const tempId = nextTempId--;
    cache.set(rawId, tempId);
    return tempId;
  };

  return {
    schemaVersion: 1,
    nodes: nodes.map((n) => ({
      id: normalizeId(String(n.id), normalizedNodeIds),
      nodeType: n.data.nodeType as string,
      transformId: (n.data.transformId as number | null) ?? null,
      position: n.position,
      params: (n.data.params as Record<string, number> | undefined) ?? {},
    })),
    edges: edges.map((e) => ({
      id: normalizeId(String(e.id), normalizedEdgeIds),
      fromNodeId: normalizeId(String(e.source), normalizedNodeIds),
      toNodeId: normalizeId(String(e.target), normalizedNodeIds),
      // Port ids come from the canvas handles (`out-<id>` / `in-<id>`);
      // null for the Source/Sink nodes' unnamed handles.
      fromPortId: parsePortHandle(e.sourceHandle, "out"),
      toPortId: parsePortHandle(e.targetHandle, "in"),
    })),
  };
}
