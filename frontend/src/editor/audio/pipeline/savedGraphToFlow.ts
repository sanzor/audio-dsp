import type { Edge, Node } from "reactflow";
import type { Graph } from "@/editor/domain/Graph/Graph";
import type { NodeType } from "@/editor/domain/Graph/Node";
import type { TransformSummary } from "@/shared/domain/Transform/TransformSummary";
import { inHandleId, outHandleId } from "./portHandles";

export type SavedGraphContent = Pick<Graph, "nodes" | "edges">;

// A saved graph as the canvas holds it, which is also the compile pipeline's
// input. Persisted port ids become handle ids; edges saved before ports existed
// have none and are resolved by resolveLegacyEdgePorts once definitions load.
export function savedGraphToFlow(
  saved: SavedGraphContent | undefined,
  summaries: ReadonlyMap<number, Pick<TransformSummary, "name">>,
): { nodes: Node[]; edges: Edge[] } {
  return {
    nodes: saved?.nodes.map((n) => {
      const isStructural = n.nodeType === "source" || n.nodeType === "sink";
      const transformName = n.transformId != null
        ? (summaries.get(n.transformId)?.name ?? String(n.id))
        : String(n.id);
      return {
        id: String(n.id),
        type: isStructural ? (n.nodeType as NodeType) : "transform",
        position: n.position,
        deletable: !isStructural,
        draggable: true,
        data: {
          label: n.nodeType === "source" ? "Input" : n.nodeType === "sink" ? "Output" : transformName,
          nodeId: n.id,
          transformId: n.transformId ?? null,
          params: n.params ?? {},
          nodeType: n.nodeType,
        },
      };
    }) ?? [],
    edges: saved?.edges.map((e) => ({
      id: String(e.id),
      source: String(e.fromNodeId),
      target: String(e.toNodeId),
      sourceHandle: e.fromPortId != null ? outHandleId(e.fromPortId) : undefined,
      targetHandle: e.toPortId != null ? inHandleId(e.toPortId) : undefined,
    })) ?? [],
  };
}
