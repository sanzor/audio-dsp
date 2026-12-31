import { useCallback, useEffect, useRef, useState } from "react";
import type { Edge, Node } from "reactflow";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { useUIStore } from "@/editor/state/UIStore";
import { contentKey } from "./canvasSync";
import { GraphHistory, historyShortcut, restoreSnapshot, type GraphSnapshot } from "./graphHistory";
import { withCatalogLabels } from "./nodeLabels";

interface UseGraphHistoryParams {
  nodes: Node[];
  edges: Edge[];
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  // After an undo or redo, with what the canvas showed before and shows now.
  onRestore: (previous: GraphSnapshot, next: GraphSnapshot) => void;
}

const isTyping = (element: Element | null) =>
  element instanceof HTMLElement &&
  (element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName));

const isModalOpen = () =>
  useUIStore.getState().modalState != null ||
  document.querySelector('[role="dialog"], [role="alertdialog"]') != null;

// Canvas wiring of GraphHistory, including the keyboard shortcuts.
export function useGraphHistory({ nodes, edges, setNodes, setEdges, onRestore }: UseGraphHistoryParams) {
  const [history] = useState(
    () => new GraphHistory((s) => contentKey(s.nodes, s.edges, useTransformStore.getState().definitions)),
  );
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  // Bumped per announced action, so that one which changes nothing is closed too.
  const [actions, setActions] = useState(0);
  const canvasRef = useRef<GraphSnapshot>({ nodes, edges });
  canvasRef.current = { nodes, edges };
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  const refresh = useCallback(() => {
    setCanUndo(history.canUndo);
    setCanRedo(history.canRedo);
  }, [history]);

  useEffect(() => {
    history.settle(canvasRef.current);
    refresh();
  }, [nodes, edges, actions, history, refresh]);

  const begin = useCallback(() => {
    history.begin(canvasRef.current);
    setActions((n) => n + 1);
  }, [history]);
  const startGesture = useCallback(() => history.startGesture(canvasRef.current), [history]);
  const endGesture = useCallback(() => {
    history.endGesture();
    setActions((n) => n + 1);
  }, [history]);
  // The canvas is being loaded from the saved graph: `keep` records that as one
  // step, otherwise the history belonged to what was there before.
  const load = useCallback(
    (next: GraphSnapshot, keep: boolean) => {
      if (keep) history.replace(canvasRef.current, next);
      else history.clear();
      refresh();
    },
    [history, refresh],
  );
  const amend = useCallback((update: (s: GraphSnapshot) => GraphSnapshot) => history.map(update), [history]);

  const travel = useCallback(
    (direction: "undo" | "redo") => {
      const previous = canvasRef.current;
      const target = history[direction](previous);
      refresh();
      if (!target) return;
      const restored = restoreSnapshot(previous, target);
      const next = {
        nodes: withCatalogLabels(restored.nodes, useTransformStore.getState().summaries),
        edges: restored.edges,
      };
      canvasRef.current = next;
      setNodes(next.nodes);
      setEdges(next.edges);
      onRestoreRef.current(previous, next);
    },
    [history, refresh, setNodes, setEdges],
  );
  const undo = useCallback(() => travel("undo"), [travel]);
  const redo = useCallback(() => travel("redo"), [travel]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const direction = historyShortcut(event);
      if (!direction || isTyping(document.activeElement) || isModalOpen()) return;
      event.preventDefault();
      travel(direction);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [travel]);

  return { canUndo, canRedo, undo, redo, begin, startGesture, endGesture, load, amend };
}
