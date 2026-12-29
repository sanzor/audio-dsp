import { useCallback, useMemo } from "react"
import type { Edge as RFEdge, Node as RFNode } from "reactflow"
import { useTransformDependencies } from "@/editor/audio/hooks/useTransformDependencies"
import { useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore"
import { runPipeline, type CompileGraphResult } from "@/editor/audio/pipeline/runPipeline"
import { useAudioEffectsStore, type RuntimeStatus } from "@/editor/state/AudioEffectsStore"
import { useTransformStore } from "@/shared/catalog/TransformStore"
import { useWorkletStore } from "@/editor/state/WorkletStore"

function getRuntimeStatus(result: CompileGraphResult): RuntimeStatus {
  if (result.ok) return "idle"
  if (result.reason === "empty_graph") return "idle"
  if (result.reason === "missing_binaries" || result.reason === "missing_definitions") return "hydrating"
  return "error"
}

function saveCompileResult(result: CompileGraphResult): void {
  const { setCompiledGraph, setRuntimeState } = useAudioEffectsStore.getState()
  const { setGraphPlaybackState } = useWorkletStore.getState()
  if (result.ok) {
    setCompiledGraph(result.descriptor)
    setGraphPlaybackState({ compiled: true, playable: false, reason: "Compiled graph is ready to activate." })
    setRuntimeState("idle", null)
  } else {
    // A failed compile must not leave the previous graph's effects running.
    setCompiledGraph(null)
    useWorkletStore.getState().workletController.clearGraph()
    setGraphPlaybackState({ compiled: false, playable: false, reason: null })
    setRuntimeState(getRuntimeStatus(result), result.detail)
  }
}

export function useGraphCompiler(
  graphId: number | undefined,
  nodes: RFNode[],
  edges: RFEdge[],
): { compileNow: (nodesOverride?: RFNode[]) => CompileGraphResult } {
  const transformIds = useMemo(
    () => nodes.map((n) => n.data.transformId as number | null | undefined).filter((id): id is number => id != null),
    [nodes],
  )
  useTransformDependencies(transformIds)
  const binaries = useWasmBinaryStore((s) => s.binaries)
  const definitions = useTransformStore((s) => s.definitions)

  const compileNow = useCallback((nodesOverride?: RFNode[]): CompileGraphResult => {
    const result = runPipeline({
      graphParams: { graphId, nodes: nodesOverride ?? nodes, edges },
      binaries,
      definitions,
    })
    saveCompileResult(result)
    return result
  }, [graphId, nodes, edges, binaries, definitions])

  return { compileNow }
}
