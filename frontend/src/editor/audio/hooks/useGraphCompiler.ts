import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { Edge as RFEdge, Node as RFNode } from "reactflow"
import { useTransformDependencies } from "@/editor/audio/hooks/useTransformDependencies"
import { useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore"
import { runPipeline, type CompileGraphResult } from "@/editor/audio/pipeline/runPipeline"
import {
  CompileWaiter,
  isAwaitingDownloads,
  WAITING_FOR_TRANSFORMS,
  type CompileWaitState,
} from "@/editor/audio/pipeline/compileWaiter"
import { resolveLegacyEdgePorts } from "@/editor/components/canvas/canvas-connections"
import { useAudioEffectsStore, type RuntimeStatus } from "@/editor/state/AudioEffectsStore"
import { useTransformStore } from "@/shared/catalog/TransformStore"
import { useWorkletStore } from "@/editor/state/WorkletStore"

function getRuntimeStatus(result: CompileGraphResult): RuntimeStatus {
  if (result.ok) return "idle"
  if (result.reason === "empty_graph") return "idle"
  return "error"
}

function saveCompileResult(result: CompileGraphResult): void {
  const { setCompiledGraph, setRuntimeState } = useAudioEffectsStore.getState()
  const { setGraphPlaybackState } = useWorkletStore.getState()
  // Not a result yet: what is playing keeps playing.
  if (isAwaitingDownloads(result)) {
    setRuntimeState("hydrating", WAITING_FOR_TRANSFORMS)
    return
  }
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
): { compileNow: (nodesOverride?: RFNode[]) => CompileGraphResult; compileWait: CompileWaitState } {
  const transformIds = useMemo(
    () => nodes.map((n) => n.data.transformId as number | null | undefined).filter((id): id is number => id != null),
    [nodes],
  )
  const { missingDefinitionIds, primitiveIds, failure, retry } = useTransformDependencies(transformIds)
  const binaries = useWasmBinaryStore((s) => s.binaries)
  const definitions = useTransformStore((s) => s.definitions)

  // A waiting compile runs later, on whatever the canvas holds by then.
  const latestRef = useRef({ graphId, nodes, edges, binaries, definitions, retry })
  latestRef.current = { graphId, nodes, edges, binaries, definitions, retry }

  const [compileWait, setCompileWait] = useState<CompileWaitState>({ waiting: false, result: null })
  const [waiter] = useState(
    () =>
      new CompileWaiter<RFNode[]>({
        attempt: (nodesOverride) => {
          const latest = latestRef.current
          const canvasNodes = nodesOverride ?? latest.nodes
          return runPipeline({
            graphParams: {
              graphId: latest.graphId,
              nodes: canvasNodes,
              // The canvas may not have given legacy edges their ports yet.
              edges: resolveLegacyEdgePorts(canvasNodes, latest.edges, latest.definitions),
            },
            binaries: latest.binaries,
            definitions: latest.definitions,
          })
        },
        apply: saveCompileResult,
        onCancel: () => useAudioEffectsStore.getState().setRuntimeState("idle", null),
        onChange: setCompileWait,
        retry: () => latestRef.current.retry(),
        now: () => Date.now(),
        setTimer: (run, ms) => globalThis.setTimeout(run, ms),
        clearTimer: (timer) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
      }),
  )

  // Before the update below: a waiting compile belongs to the graph it was asked on.
  useEffect(() => () => waiter.cancel(), [graphId, waiter])

  const ready = missingDefinitionIds.length === 0 && primitiveIds.every((id) => binaries.has(id))
  useEffect(() => {
    waiter.update({ ready, failure })
  }, [waiter, ready, failure, nodes, edges, binaries, definitions])

  const compileNow = useCallback((nodesOverride?: RFNode[]) => waiter.request(nodesOverride), [waiter])

  return { compileNow, compileWait }
}
