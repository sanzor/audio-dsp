import { WorkletMessageSender } from '../../../shared/worklet/WorkletMessageSender'
import type { CompiledGraphResult } from '@/editor/audio/pipeline/compile-graph/compileGraph'
import type { CompiledGraph } from '@/shared/worklet/compiledGraph'
import { useWorkletStore } from '@/editor/state/WorkletStore'
import { useAudioEffectsStore } from '@/editor/state/AudioEffectsStore'
import { useTransformStore } from '@/shared/catalog/TransformStore'

function transformLabel(transformId: number | null | undefined): string {
  if (transformId == null) return 'A transform'
  const name = useTransformStore.getState().summaries.get(transformId)?.name
  return name ? `Transform "${name}"` : `Transform ${transformId}`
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

  connectWorklet(port: MessagePort): void {
    const sender = new WorkletMessageSender(port)
    this.sender = sender
    this.latestLoadId = null
    this.active = null
    this.pending = null

    sender.onGraphReady(({ loadId, failedNodes }) => {
      if (loadId !== this.latestLoadId) return
      this.active = this.pending
      this.pending = null
      const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
      if (failedNodes.length > 0) {
        const names = [...new Set(failedNodes.map((f) => transformLabel(f.transformId)))].join(', ')
        setGraphPlaybackState({ compiled: true, playable: false, reason: `${names} failed to load in the worklet.` })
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
        reason: `${transformLabel(transformId)} crashed during playback; effects are bypassed until the graph is reloaded.`,
      })
      setWorkletState('error', error)
    })

    useWorkletStore.getState().setWorkletConnected(true)
  }

  disconnectWorklet(): void {
    this.sender?.dispose()
    this.sender = null
    this.latestLoadId = null
    this.active = null
    this.pending = null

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
    this.pending = descriptor.compiledGraph
    this.latestLoadId = this.sender.sendGraph(descriptor.compiledGraph, descriptor.resolved_binaries)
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
    this.sender?.sendClearGraph()
    const { setGraphPlaybackState, setWorkletState } = useWorkletStore.getState()
    setGraphPlaybackState({ compiled: false, playable: false, reason: null })
    setWorkletState('idle')
  }

  setEffects(enabled: boolean): void {
    this.sender?.sendBypass(!enabled)
  }
}
