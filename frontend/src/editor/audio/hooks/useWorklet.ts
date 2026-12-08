import { useCallback, useEffect } from "react"
import { useAudioEffectsStore } from "@/editor/state/AudioEffectsStore"
import { useWorkletStore } from "@/editor/state/WorkletStore"
import { useActiveGraphId } from "@/editor/api/graphs/useActiveGraphId"

export function useWorklet(): { uploadToWorklet: () => void; canUploadToWorklet: boolean } {
  const workletController = useWorkletStore((s) => s.workletController)
  const compiledGraph = useAudioEffectsStore((s) => s.compiledGraph)
  const workletConnected = useWorkletStore((s) => s.workletConnected)
  const effectsEnabled = useWorkletStore((s) => s.effectsEnabled)
  const activeGraphId = useActiveGraphId()

  // Only a graph compiled for the current selection may reach the worklet. A
  // compiled graph left over from another region/graph is ignored here, which
  // also covers a worklet re-created on track switch.
  const matchingGraph =
    compiledGraph != null && activeGraphId != null && compiledGraph.graphId === activeGraphId
      ? compiledGraph
      : null

  const canUploadToWorklet = matchingGraph != null && workletConnected

  useEffect(() => {
    if (matchingGraph && workletConnected && effectsEnabled) {
      workletController.loadCompiledGraphToWorklet(matchingGraph)
    }
  }, [matchingGraph, workletConnected, effectsEnabled, workletController])

  const uploadToWorklet = useCallback(() => {
    if (!matchingGraph || !workletConnected) return
    workletController.loadCompiledGraphToWorklet(matchingGraph)
  }, [matchingGraph, workletConnected, workletController])

  return { uploadToWorklet,  canUploadToWorklet }
}
