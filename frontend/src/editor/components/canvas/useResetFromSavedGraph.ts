import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { Edge, Node } from "reactflow";
import type { Graph } from "@/editor/domain/Graph/Graph";
import { savedGraphToFlow, type SavedGraphContent } from "@/editor/audio/pipeline/savedGraphToFlow";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { contentKey, shouldLoadSavedGraph } from "./canvasSync";

interface UseResetFromSavedGraphParams {
  regionId: number | null;
  graphId: number | undefined;
  graph: Graph | undefined;
  // Counts deliberate replacements of the saved graph (Clear Nodes).
  revision: number;
  nodes: Node[];
  edges: Edge[];
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  nextTempIdRef: MutableRefObject<number>;
  // The canvas is about to be replaced by the saved graph. `sameCanvas`: the
  // open graph was deliberately replaced (Clear Nodes), so this is an edit of
  // what the canvas holds rather than another document.
  onLoad?: (next: { nodes: Node[]; edges: Edge[] }, sameCanvas: boolean) => void;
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

// The saved content only, in a fixed key order: the save response and the
// workspace refetch build their graph objects differently.
function savedGraphKey(graph: Graph): string {
  return JSON.stringify({
    nodes: graph.nodes.map(({ id, nodeType, transformId, position, params }) => ({
      id, nodeType, transformId, position, params,
    })),
    edges: graph.edges.map(({ id, fromNodeId, toNodeId, fromPortId, toPortId }) => ({
      id, fromNodeId, toNodeId, fromPortId, toPortId,
    })),
  });
}

const parseSaved = (key: string | null): SavedGraphContent | undefined =>
  key != null ? JSON.parse(key) : undefined;

interface Baseline {
  regionId: number | null;
  graphId: number | undefined;
  revision: number;
  savedKey: string | null;
}

// Keeps the canvas in step with the saved graph without discarding unsaved
// edits: see shouldLoadSavedGraph for when it is reloaded. It depends on the
// saved values rather than the `graph` object, which is re-created by every
// workspace refetch.
//
// `canvasGraphId` is the graph the canvas holds; it changes in the same render
// as the canvas nodes and edges. `hasUnsavedEdits` is about that graph: whether
// Save would persist something other than what is saved. `noteSaveSent` must be
// called with what a save is about to send.
export function useResetFromSavedGraph({
  regionId,
  graphId,
  graph,
  revision,
  nodes,
  edges,
  setNodes,
  setEdges,
  nextTempIdRef,
  onLoad,
}: UseResetFromSavedGraphParams) {
  const savedKey = graph ? savedGraphKey(graph) : null;
  const definitions = useTransformStore((s) => s.definitions);
  const [canvasGraphId, setCanvasGraphId] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const sentRef = useRef(new Set<string>());
  // Read by the effect, which must not run on canvas edits.
  const canvasRef = useRef({ nodes, edges });
  canvasRef.current = { nodes, edges };

  useEffect(() => {
    const saved = parseSaved(savedKey);
    // Read, not subscribed: loading a transform must not reset the canvas. Later
    // name changes are applied by the canvas's label-sync effect.
    const { summaries, definitions } = useTransformStore.getState();
    const flow = savedGraphToFlow(saved, summaries);
    const incoming = contentKey(flow.nodes, flow.edges, definitions);
    const previous = savedGraphToFlow(parseSaved(baseline?.savedKey ?? null), summaries);

    const switched = !baseline || baseline.regionId !== regionId || baseline.graphId !== graphId;
    const cleared = !switched && baseline.revision !== revision;
    const load = shouldLoadSavedGraph({
      replaced: switched || cleared,
      canvas: contentKey(canvasRef.current.nodes, canvasRef.current.edges, definitions),
      baseline: contentKey(previous.nodes, previous.edges, definitions),
      incoming,
      sent: sentRef.current,
    });
    setBaseline({ regionId, graphId, revision, savedKey });

    if (!load) {
      sentRef.current.delete(incoming);
      return;
    }
    // A save sent before this load is, from here on, a change like any other.
    sentRef.current.clear();
    onLoad?.(flow, cleared);
    // Undo can bring back ids the saved graph no longer has: never count back up.
    const seed = nextTempIdSeed(saved);
    nextTempIdRef.current = cleared ? Math.min(nextTempIdRef.current, seed) : seed;
    setNodes(flow.nodes);
    setEdges(flow.edges);
    setCanvasGraphId(saved ? (graphId ?? null) : null);
    // `baseline` is what this effect last wrote, not a reason to run it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionId, graphId, savedKey, revision, setNodes, setEdges, nextTempIdRef]);

  const baselineKey = useMemo(() => {
    const flow = savedGraphToFlow(parseSaved(baseline?.savedKey ?? null), new Map());
    return contentKey(flow.nodes, flow.edges, definitions);
  }, [baseline?.savedKey, definitions]);
  const canvasKey = useMemo(() => contentKey(nodes, edges, definitions), [nodes, edges, definitions]);

  const noteSaveSent = useCallback((savingGraphId: number, sentNodes: Node[], sentEdges: Edge[]) => {
    if (savingGraphId !== graphId) return;
    sentRef.current.add(contentKey(sentNodes, sentEdges, useTransformStore.getState().definitions));
  }, [graphId]);

  return { canvasGraphId, hasUnsavedEdits: baseline != null && canvasKey !== baselineKey, noteSaveSent };
}
