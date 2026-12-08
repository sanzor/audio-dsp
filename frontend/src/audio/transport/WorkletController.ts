import { WorkletMessageSender } from './WorkletMessageSender'
import type { CompiledGraphResult } from '@/audio/pipeline/compile-graph/compileGraph'
import { useWorkletStore } from '@/Stores/WorkletStore'
import { useAudioEffectsStore } from '@/Stores/AudioEffectsStore'
import { useTransformStore } from '@/Stores/TransformStore'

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

  connectWorklet(port: MessagePort): void {
    const sender = new WorkletMessageSender(port)
    this.sender = sender
    this.latestLoadId = null

    sender.onGraphReady(({ loadId, failedNodes }) => {
      if (loadId !== this.latestLoadId) return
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
    this.latestLoadId = this.sender.sendGraph(descriptor.compiledGraph, descriptor.resolved_binaries)
  }

  setEffects(enabled: boolean): void {
    this.sender?.sendBypass(!enabled)
  }
}
