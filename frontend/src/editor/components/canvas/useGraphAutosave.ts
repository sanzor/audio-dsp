import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Edge, Node } from "reactflow";
import { graphSaver } from "@/editor/api/graphs/graphAutosave";
import { flowToGraphRepr } from "@/editor/audio/pipeline/flowToGraphRepr";
import { useProjectStore } from "@/shared/auth/stores/projectStore";

interface UseGraphAutosaveParams {
  // The graph the canvas holds (not the selected one, which changes first).
  canvasGraphId: number | null;
  nodes: Node[];
  edges: Edge[];
  // Content keys of the canvas and of the saved graph it is in step with.
  canvasKey: string;
  savedKey: string;
}

// Hands the canvas's content to the saver, and tells it when the user leaves.
export function useGraphAutosave({ canvasGraphId, nodes, edges, canvasKey, savedKey }: UseGraphAutosaveParams): void {
  const dragging = nodes.some((node) => node.dragging);
  const latestRef = useRef({ nodes, edges, savedKey });
  latestRef.current = { nodes, edges, savedKey };

  useEffect(() => {
    const workspaceId = useProjectStore.getState().activeProject?.project_id;
    if (canvasGraphId == null || workspaceId == null) return;
    const { nodes, edges, savedKey } = latestRef.current;
    graphSaver.change(
      canvasGraphId,
      { state: JSON.stringify(flowToGraphRepr(nodes, edges)), key: canvasKey },
      { workspaceId, savedKey, dragging },
    );
  }, [canvasGraphId, canvasKey, dragging]);

  // Another region, set, track, graph or project, or the canvas unmounting.
  useEffect(() => {
    if (canvasGraphId == null) return;
    return () => graphSaver.flush(canvasGraphId);
  }, [canvasGraphId]);
}

// What the toolbar says next to Save.
export function useSaveStatus(graphId: number | undefined) {
  const status = useSyncExternalStore(graphSaver.subscribe, () =>
    graphId != null ? graphSaver.status(graphId) : null,
  );
  const failure = useSyncExternalStore(graphSaver.subscribe, () =>
    graphId != null ? graphSaver.failure(graphId) : null,
  );
  const failedElsewhere = useSyncExternalStore(graphSaver.subscribe, () => graphSaver.hasFailureElsewhere(graphId));
  return { status, failure, failedElsewhere };
}
