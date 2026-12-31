import { useCallback, useMemo, useState } from "react";
import type { Edge as RFEdge, Node as RFNode } from "reactflow";
import { useResolveTransformDefinitions } from "@/shared/catalog/queries";
import { computeNodeDisableSafety, type NodeDisableSafety } from "./compositeReachability";
import type { CompositeNodeData, CompositeIoNodeData } from "./composite-canvas-node";
import { usePublishedIds } from "./useLeafDefinitions";
import type { CanvasNode, EditingCompositeGraph, FlowSelection } from "@/creator/state/CompositeCanvasStore";

// Which nodes are the composite's Input/Output boundary nodes in each
// direction — shared by the reachability-safety coloring below and the
// ghost-slot visibility check (zero IO nodes in a direction means that
// ghost slot should still be showing).
function exposedDirectionNodeIds(editingGraph: EditingCompositeGraph) {
  const inputNodeIds = new Set<number>();
  const outputNodeIds = new Set<number>();
  for (const n of editingGraph.nodes.values()) {
    if (n.node_kind === "input") inputNodeIds.add(n.node_id);
    else if (n.node_kind === "output") outputNodeIds.add(n.node_id);
  }
  return { inputNodeIds, outputNodeIds };
}

type NodeSize = { width: number; height: number };

// Derives the ReactFlow-facing view-model (nodes/edges + exposed-boundary
// flags) from the in-progress editing graph, plus what React Flow reports back
// about its nodes: selection (from the store) and measured size (kept here).
export function useCompositeGraphView(
  editingGraph: EditingCompositeGraph | null,
  readOnly: boolean,
  selection: FlowSelection
) {
  const distinctTransformIds = useMemo(
    () =>
      editingGraph
        ? [
            ...new Set(
              [...editingGraph.nodes.values()]
                .filter((n): n is Extract<CanvasNode, { node_kind: "leaf" }> => n.node_kind === "leaf")
                .map((n) => n.transform_id)
            ),
          ]
        : [],
    [editingGraph]
  );
  // Only published leaves go through the published resolve; never-published
  // ones resolve from their draft (useLeafDefinitions), and resolving them
  // here would write an empty definition into the shared catalog store.
  const publishedIds = usePublishedIds();
  const publishedLeafIds = useMemo(
    () => distinctTransformIds.filter((id) => publishedIds?.has(id)),
    [distinctTransformIds, publishedIds]
  );
  useResolveTransformDefinitions(publishedLeafIds);

  // Phase 3 reachability coloring — recomputed on every graph edit (node/
  // edge add/remove, disable toggle all produce a new `editingGraph`
  // reference, since every store mutation replaces it). Purely client-side;
  // no equivalent traversal exists in composite_validator.rs. See
  // compositeReachability.ts and agents/decisions/0005-composite-node-inspector.md.
  const nodeSafety = useMemo(() => {
    if (!editingGraph) return new Map<number, NodeDisableSafety>();
    const { inputNodeIds: exposedInputNodeIds, outputNodeIds: exposedOutputNodeIds } =
      exposedDirectionNodeIds(editingGraph);
    return computeNodeDisableSafety({
      nodeIds: [...editingGraph.nodes.keys()],
      edges: [...editingGraph.edges.values()],
      exposedInputNodeIds,
      exposedOutputNodeIds,
      disabledNodes: editingGraph.disabledNodes,
    });
  }, [editingGraph]);

  // Ghost-slot visibility (composite-io-placeholder.tsx): each direction's
  // hint disappears independently the moment at least one port in that
  // direction is exposed — deliberately NOT gated on nodes.size === 0, since
  // a composite can have leaf nodes placed but nothing exposed yet.
  const { hasExposedInput, hasExposedOutput } = useMemo(() => {
    if (!editingGraph) return { hasExposedInput: false, hasExposedOutput: false };
    const { inputNodeIds, outputNodeIds } = exposedDirectionNodeIds(editingGraph);
    return { hasExposedInput: inputNodeIds.size > 0, hasExposedOutput: outputNodeIds.size > 0 };
  }, [editingGraph]);

  // A rebuilt node without its measured size is hidden until React Flow
  // measures it again, which swallows a click that rebuilds it on mouse down
  // (it selects the node).
  const [sizes, setSizes] = useState<ReadonlyMap<string, NodeSize>>(new Map());
  const setNodeSizes = useCallback((measured: ({ id: string } & NodeSize)[]) => {
    setSizes((current) => {
      const changed = measured.filter(
        ({ id, width, height }) => current.get(id)?.width !== width || current.get(id)?.height !== height
      );
      if (changed.length === 0) return current;
      const next = new Map(current);
      for (const { id, width, height } of changed) next.set(id, { width, height });
      return next;
    });
  }, []);

  const rfNodes: RFNode<CompositeNodeData | CompositeIoNodeData>[] = useMemo(
    () =>
      editingGraph
        ? [...editingGraph.nodes.values()].map((n: CanvasNode) => ({
            ...sizes.get(String(n.node_id)),
            ...(n.node_kind === "leaf"
              ? {
                  id: String(n.node_id),
                  type: "composite",
                  position: n.position,
                  selected: selection.nodes.has(n.node_id),
                  data: {
                    nodeId: n.node_id,
                    transformId: n.transform_id,
                    disabled: editingGraph.disabledNodes.has(n.node_id),
                    safety: nodeSafety.get(n.node_id) ?? "safe",
                    readOnly,
                  },
                }
              : {
                  id: String(n.node_id),
                  type: "compositeIo",
                  position: n.position,
                  selected: selection.nodes.has(n.node_id),
                  data: {
                    nodeId: n.node_id,
                    direction: n.node_kind,
                    name: n.name,
                    readOnly,
                  },
                }),
          }))
        : [],
    [editingGraph, nodeSafety, readOnly, selection, sizes]
  );

  const rfEdges: RFEdge[] = useMemo(
    () =>
      editingGraph
        ? [...editingGraph.edges].map(([id, e]) => ({
            id,
            selected: selection.edges.has(id),
            source: String(e.from_node_id),
            target: String(e.to_node_id),
            sourceHandle: `out-${e.from_port}`,
            targetHandle: `in-${e.to_port}`,
          }))
        : [],
    [editingGraph, selection]
  );

  return { rfNodes, rfEdges, hasExposedInput, hasExposedOutput, setNodeSizes };
}
