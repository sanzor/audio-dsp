import { useEffect, type MutableRefObject } from "react";
import type { Edge, Node } from "reactflow";
import type { Graph } from "@/editor/domain/Graph/Graph";
import type { NodeType } from "@/editor/domain/Graph/Node";
import { inHandleId, outHandleId } from "@/editor/audio/pipeline/portHandles";
import { useTransformStore } from "@/shared/catalog/TransformStore";

interface UseResetFromSavedGraphParams {
  regionId: number | null;
  graphId: number | undefined;
  graph: Graph | undefined;
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  nextTempIdRef: MutableRefObject<number>;
}

function nextTempIdSeed(graph?: SavedGraphContent) {
  if (!graph) return -1;

  const ids = [
    ...graph.nodes.map((node) => node.id),
    ...graph.edges.map((edge) => edge.id),
  ];

  const minId = ids.length > 0 ? Math.min(...ids, -1) : -1;
  return minId - 1;
}

type SavedGraphContent = Pick<Graph, "nodes" | "edges">;

// Only what the canvas renders, in a fixed key order: the save response and the
// workspace refetch build their graph objects differently. `updatedAt` makes a
// save count as a change even when its content equals the previous one (Clear
// Nodes on an already-empty graph must still clear unsaved nodes).
function savedGraphKey(graph: Graph): string {
  return JSON.stringify({
    updatedAt: graph.updatedAt,
    nodes: graph.nodes.map(({ id, nodeType, transformId, position, params }) => ({
      id, nodeType, transformId, position, params,
    })),
    edges: graph.edges.map(({ id, fromNodeId, toNodeId, fromPortId, toPortId }) => ({
      id, fromNodeId, toNodeId, fromPortId, toPortId,
    })),
  });
}

// Replaces the canvas with the saved graph, discarding unsaved edits. It must
// therefore run only when the region, the graph id or the saved graph change.
// It depends on the saved values rather than the `graph` object, which is
// re-created by every workspace refetch.
export function useResetFromSavedGraph({
  regionId,
  graphId,
  graph,
  setNodes,
  setEdges,
  nextTempIdRef,
}: UseResetFromSavedGraphParams): void {
  const savedKey = graph ? savedGraphKey(graph) : null;

  useEffect(() => {
    const saved: SavedGraphContent | undefined = savedKey != null ? JSON.parse(savedKey) : undefined;
    // Read, not subscribed: loading a transform must not reset the canvas. Later
    // name changes are applied by the canvas's label-sync effect.
    const { summaries } = useTransformStore.getState();

    nextTempIdRef.current = nextTempIdSeed(saved);

    setNodes(
      saved?.nodes.map((n) => {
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
      }) ?? []
    );
    // Persisted port ids become handle ids. Edges saved before ports existed
    // have none and are resolved by the canvas once definitions load.
    setEdges(
      saved?.edges.map((e) => ({
        id: String(e.id),
        source: String(e.fromNodeId),
        target: String(e.toNodeId),
        sourceHandle: e.fromPortId != null ? outHandleId(e.fromPortId) : undefined,
        targetHandle: e.toPortId != null ? inHandleId(e.toPortId) : undefined,
      })) ?? []
    );
  }, [regionId, graphId, savedKey, setNodes, setEdges, nextTempIdRef]);
}
