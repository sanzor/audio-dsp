import { useCallback, useEffect, useRef, useState } from "react";
import type { Node, Edge } from "reactflow";
import type { CompileGraphResult } from "@/editor/audio/pipeline/runPipeline";
import type { CompileWaitState } from "@/editor/audio/pipeline/compileWaiter";
import { saveCompileView } from "./saveCompileView";
import type { SaveCompileStatusState } from "./save-compile-status-overlay";

interface UseSaveCompileFlowParams {
  graphId: number | undefined;
  nodes: Node[];
  edges: Edge[];
  handleSaveGraph: (graphId: number, nodes: Node[], edges: Edge[]) => Promise<void>;
  compileNow: () => CompileGraphResult;
  compileWait: CompileWaitState;
}

export function useSaveCompileFlow({
  graphId,
  nodes,
  edges,
  handleSaveGraph,
  compileNow,
  compileWait,
}: UseSaveCompileFlowParams): {
  saveState: "hidden" | "saving" | "success" | "error";
  saveProgress: number;
  saveCompileState: SaveCompileStatusState;
  saveCompileMessage: string | null;
  handleSave: () => Promise<void>;
} {
  const [saveProgress, setSaveProgress] = useState(0);
  const [saveState, setSaveState] = useState<"hidden" | "saving" | "success" | "error">("hidden");
  // Whether the compile after a save has yet to end, and why it failed.
  const [compilePending, setCompilePending] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const saveProgressTimerRef = useRef<number | null>(null);
  const saveHideTimerRef = useRef<number | null>(null);
  // What is shown when a save finishes, which may differ from what was saved.
  const latestRef = useRef({ graphId, compileNow });
  latestRef.current = { graphId, compileNow };

  const clearSaveTimers = useCallback(() => {
    if (saveProgressTimerRef.current != null) {
      window.clearInterval(saveProgressTimerRef.current);
      saveProgressTimerRef.current = null;
    }
    if (saveHideTimerRef.current != null) {
      window.clearTimeout(saveHideTimerRef.current);
      saveHideTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSaveTimers, [clearSaveTimers]);

  // A compile status belongs to the graph it was saved on.
  useEffect(() => {
    setCompilePending(false);
    setCompileError(null);
  }, [graphId]);

  // Whichever compile ends first after the save answers for it; a later one
  // that succeeds clears the error.
  useEffect(() => {
    if (compileWait.waiting) return;
    const { result } = compileWait;
    if (compilePending) {
      setCompilePending(false);
      setCompileError(result && !result.ok ? result.detail : null);
    } else if (result?.ok) {
      setCompileError(null);
    }
  }, [compileWait, compilePending]);

  const handleSave = useCallback(async () => {
    if (graphId == null || saveState === "saving") return;

    clearSaveTimers();
    setSaveState("saving");
    setSaveProgress(8);
    saveProgressTimerRef.current = window.setInterval(() => {
      setSaveProgress((current) => {
        const remaining = 94 - current;
        if (remaining <= 0) return current;
        return current + Math.max(1, remaining * 0.18);
      });
    }, 140);

    try {
      await handleSaveGraph(graphId, nodes, edges);
      // Another graph selected meanwhile: leave its worklet and status alone.
      if (latestRef.current.graphId === graphId) {
        setCompilePending(true);
        setCompileError(null);
        latestRef.current.compileNow();
      }
      clearSaveTimers();
      setSaveState("success");
      setSaveProgress(100);
      saveHideTimerRef.current = window.setTimeout(() => {
        setSaveState("hidden");
        setSaveProgress(0);
        saveHideTimerRef.current = null;
      }, 550);
    } catch (error) {
      // Shown here and in the save status; onClick has nobody to throw to.
      console.error("Failed to save graph:", error);
      clearSaveTimers();
      setSaveState("error");
      setSaveProgress(100);
      saveHideTimerRef.current = window.setTimeout(() => {
        setSaveState("hidden");
        setSaveProgress(0);
        saveHideTimerRef.current = null;
      }, 1800);
    }
  }, [graphId, nodes, edges, handleSaveGraph, saveState, clearSaveTimers]);

  const { saveCompileState, saveCompileMessage } = saveCompileView(compilePending, compileWait.waiting, compileError);

  return { saveState, saveProgress, saveCompileState, saveCompileMessage, handleSave };
}
