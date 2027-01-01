import { WorkletMessageSender } from '../../../shared/worklet/WorkletMessageSender'
import type { CompiledGraphResult } from '@/editor/audio/pipeline/compile-graph/compileGraph'
import type { CompiledGraph } from '@/shared/worklet/compiledGraph'
import type { TimedGraph, Transport } from '@/shared/worklet/graph-worklet'
import type { RegionGraph } from '@/editor/audio/regionGraphs'
import { runPipeline } from '@/editor/audio/pipeline/runPipeline'
import { savedGraphToFlow } from '@/editor/audio/pipeline/savedGraphToFlow'
import { resolveLegacyEdgePorts } from '@/editor/components/canvas/canvas-connections'
import { useGraphStore } from '@/editor/state/GraphStore'
import { useRegionStore } from '@/editor/state/RegionStore'
import { useWasmBinaryStore } from '@/shared/catalog/WasmBinaryStore'
import { useWorkletStore } from '@/editor/state/WorkletStore'
import { useAudioEffectsStore } from '@/editor/state/AudioEffectsStore'
import { useTransformStore } from '@/shared/catalog/TransformStore'

function transformLabel(transformId: number | null | undefined): string {
  if (transformId == null) return 'A transform'
  const name = useTransformStore.getState().summaries.get(transformId)?.name
  return name ? `Transform "${name}"` : `Transform ${transformId}`
}

// Resolves each referenced saved graph into what the worklet runs.
function compileRegionGraphs(timeline: RegionGraph[]) {
  const { graphs } = useGraphStore.getState()
  const { regions } = useRegionStore.getState()
  const { definitions } = useTransformStore.getState()
  const { binaries } = useWasmBinaryStore.getState()

  const timed: TimedGraph[] = []
  const resolved: Record<number, Uint8Array> = {}
  // Definitions or binaries are still loading: a partial set must not be sent.
  let hydrating = false
  // One per region whose graph can't run (it plays dry).
  const errors: string[] = []

  for (const { start, end, graphId } of timeline) {
    const graph = graphs.get(graphId)
    if (!graph) continue

    const flow = savedGraphToFlow(graph, new Map())
    const result = runPipeline({
      graphParams: { graphId, nodes: flow.nodes, edges: resolveLegacyEdgePorts(flow.nodes, flow.edges, definitions) },
      binaries,
      definitions,
    })

    if (result.ok) {
      timed.push({ start, end, graph: result.descriptor.compiledGraph })
      Object.assign(resolved, result.descriptor.resolved_binaries)
    } else if (result.reason === 'missing_binaries' || result.reason === 'missing_definitions') {
      hydrating = true
    } else if (result.reason !== 'empty_graph') {
      const name = regions.get(graph.regionId)?.name ?? graph.regionId
      errors.push(`Region "${name}" plays dry: ${result.detail}`)
    }
  }

  return { timed, resolved, hydrating, errors }
}

export class WorkletController {
  private sender: WorkletMessageSender | null = null
  // The load the worklet is expected to answer for. Replies tagged with any
  // other id come from a superseded (or cleared) load and are ignored, so an
  // old graph can never mark the current one ready or crashed.
  private latestLoadId: number | null = null
  // The graph the worklet is running, and the one it is still loading (if
  // any). UPDATE_PARAMS indexes into the most recently sent graph, so the
  // node-id -> execution-index mapping reads from `pending` first.
  private active: CompiledGraph | null = null
  private pending: CompiledGraph | null = null
  // True while the latest load is a region set's graphs rather than one graph.
  private overTime = false
  private stopEffectsSync: (() => void) | null = null

  connectWorklet(port: MessagePort): void {
    const sender = new WorkletMessageSender(port)
    this.sender = sender
    this.latestLoadId = null
    this.active = null
    this.pending = null
    this.setOverTime(false)
    this.syncEffects(sender)

    sender.onGraphReady(({ loadId, failedNodes }) => {
      if (loadId !== this.latestLoadId) return
      this.active = this.pending
      this.pending = null
      const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
      if (failedNodes.length > 0) {
        const names = [...new Set(failedNodes.map((f) => transformLabel(f.transformId)))].join(', ')
        const effect = this.overTime ? ' Its region plays dry.' : ''
        setGraphPlaybackState({ compiled: true, playable: false, reason: `${names} failed to load in the worklet.${effect}` })
        setWorkletState('error', failedNodes.map((f) => f.error).join('; '))
        return
      }
      setGraphPlaybackState({ compiled: true, playable: true, reason: null })
      setWorkletState('ready')
    })

    sender.onGraphLoadFailed(({ loadId, error }) => {
      if (loadId !== this.latestLoadId) return
      this.pending = null
      const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
      setGraphPlaybackState({ compiled: true, playable: false, reason: 'The audio worklet failed to load the graph.' })
      setWorkletState('error', error)
    })

    sender.onRuntimeError(({ loadId, transformId, error }) => {
      if (loadId !== this.latestLoadId) return
      const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
      setGraphPlaybackState({
        compiled: true,
        playable: false,
        reason: this.overTime
          ? `${transformLabel(transformId)} crashed during playback; its region plays dry until the set is reloaded.`
          : `${transformLabel(transformId)} crashed during playback; effects are bypassed until the graph is reloaded.`,
      })
      setWorkletState('error', error)
    })

    useWorkletStore.getState().setWorkletConnected(true)
  }

  disconnectWorklet(): void {
    this.stopEffectsSync?.()
    this.stopEffectsSync = null
    this.sender?.dispose()
    this.sender = null
    this.latestLoadId = null
    this.active = null
    this.pending = null
    this.setOverTime(false)

    const compiled = useAudioEffectsStore.getState().compiledGraph != null
    const { setWorkletConnected, setGraphPlaybackState } = useWorkletStore.getState()
    setWorkletConnected(false)
    setGraphPlaybackState({ compiled, playable: false, reason: 'Worklet is disconnected.' })
  }

  loadCompiledGraphToWorklet(descriptor: CompiledGraphResult): void {
    if (!this.sender) return
    const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
    setWorkletState('sending', 'Loading graph in audio worklet...')
    setGraphPlaybackState({ compiled: true, playable: false, reason: 'Waiting for the worklet to finish loading the graph.' })
    this.setOverTime(false)
    this.pending = descriptor.compiledGraph
    this.latestLoadId = this.sender.sendGraph(descriptor.compiledGraph, descriptor.resolved_binaries)
  }

  // Compiles the referenced graphs and loads one per time range; the worklet
  // picks by media position. There is no single graph to patch, so updateParams
  // returns false until the next loadCompiledGraphToWorklet.
  loadRegionGraphsToWorklet(timeline: RegionGraph[]): void {
    const { timed, resolved, hydrating, errors } = compileRegionGraphs(timeline)
    const { setRuntimeState } = useAudioEffectsStore.getState()
    if (hydrating) setRuntimeState('hydrating', 'Fetching transform binaries...')
    else if (errors.length > 0) setRuntimeState('error', errors.join(' '))
    else setRuntimeState('idle', null)

    if (hydrating || timed.length === 0) {
      this.clearGraph()
      return
    }
    if (!this.sender) return
    const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
    setWorkletState('sending', 'Loading region set in audio worklet...')
    setGraphPlaybackState({ compiled: true, playable: false, reason: 'Waiting for the worklet to finish loading the region set.' })
    this.active = null
    this.pending = null
    this.setOverTime(true)
    this.latestLoadId = this.sender.sendRegionGraphs(timed, resolved)
  }

  syncTransport(transport: Transport): void {
    this.sender?.sendTransport(transport)
  }

  // The one place that tells the worklet about the effects toggle: on connect,
  // because a new worklet starts bypassed, and on every change after that. It
  // doesn't depend on there being a graph: without one the worklet is dry anyway.
  private syncEffects(sender: WorkletMessageSender): void {
    this.stopEffectsSync?.()
    sender.sendBypass(!useWorkletStore.getState().effectsEnabled)
    this.stopEffectsSync = useWorkletStore.subscribe((state, previous) => {
      if (state.effectsEnabled !== previous.effectsEnabled) sender.sendBypass(!state.effectsEnabled)
    })
  }

  private setOverTime(overTime: boolean): void {
    this.overTime = overTime
    useWorkletStore.getState().setRegionGraphsActive(overTime)
  }

  // Changes one node's params in the running graph without reloading it:
  // no dry gap, and the node's internal state (filters, delay lines) is kept.
  // `params` must already be in the transform's param_order. Returns false if
  // the node isn't in the graph the worklet is running/loading.
  updateParams(nodeId: number, params: number[]): boolean {
    const target = this.pending ?? this.active
    if (!this.sender || !target) return false
    const nodeIndex = target.executionOrder.findIndex((n) => n.nodeId === nodeId)
    if (nodeIndex === -1) return false

    // Keep the stored compiled graph(s) in step so a later resend of the same
    // descriptor (effects toggled, worklet re-created) doesn't revert the
    // change. Mutated in place on purpose: replacing the store's compiledGraph
    // would retrigger the load effect and reload the graph.
    for (const graph of [this.pending, this.active]) {
      const node = graph?.executionOrder.find((n) => n.nodeId === nodeId)
      if (node) node.params = [...params]
    }
    this.sender.sendUpdateParams(nodeIndex, params)
    return true
  }

  // Drops the running graph: audio passes through dry until the next load.
  clearGraph(): void {
    this.latestLoadId = null
    this.active = null
    this.pending = null
    this.setOverTime(false)
    this.sender?.sendClearGraph()
    const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
    setGraphPlaybackState({ compiled: false, playable: false, reason: null })
    setWorkletState('idle')
  }
}
