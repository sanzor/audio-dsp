import { useCallback, useRef } from 'react'
import type WaveSurfer from 'wavesurfer.js'
import { useWorkletStore } from '@/editor/state/WorkletStore'
import { useAudioEffectsStore } from '@/editor/state/AudioEffectsStore'
import { attachTransportSync } from '@/editor/audio/transport/transportSync'
import { GRAPH_WORKLET_NODE_OPTIONS } from '@/shared/worklet/graphWorkletNodeOptions'

const GRAPH_WORKLET_URL = new URL('../../../shared/worklet/graph-worklet.js', import.meta.url).href

export function useWorkletSetup() {
  const graphController = useWorkletStore(s => s.workletController)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const onWaveformBound = useCallback((ws: WaveSurfer): (() => void) => {
    let disposed = false
    let audioCtx: AudioContext | null = null
    let source: MediaElementAudioSourceNode | null = null
    let workletNode: AudioWorkletNode | null = null
    let stopTransportSync: (() => void) | null = null

    const setup = async () => {
      try {
        const mediaElement = ws.getMediaElement()
        audioCtx = new AudioContext()
        audioCtxRef.current = audioCtx

        await audioCtx.audioWorklet.addModule(GRAPH_WORKLET_URL)
        if (disposed || (audioCtx.state as string) === 'closed') return

        source = audioCtx.createMediaElementSource(mediaElement)
        try {
          workletNode = new AudioWorkletNode(audioCtx, 'graph-worklet', GRAPH_WORKLET_NODE_OPTIONS)
        } catch (error) {
          if (disposed) return
          if (error instanceof DOMException && error.name === 'InvalidStateError') {
            source?.disconnect()
            source = null
            return
          }
          throw error
        }
        if (disposed || (audioCtx.state as string) === 'closed') return

        source.connect(workletNode)
        workletNode.connect(audioCtx.destination)
        graphController.connectWorklet(workletNode.port)
        const context = audioCtx
        stopTransportSync = attachTransportSync(
          mediaElement,
          () => context.currentTime,
          (transport) => graphController.syncTransport(transport),
        )
        // A new worklet starts bypassed; it only goes live once there is a
        // graph for it to run, not merely because effects are switched on.
        const hasGraph = useAudioEffectsStore.getState().compiledGraph != null
        graphController.setEffects(hasGraph && useWorkletStore.getState().effectsEnabled)
      } catch (error) {
        if (disposed) return
        if (error instanceof DOMException && error.name === 'InvalidStateError') return
        console.error('Failed to initialize waveform effects chain', error)
      }
    }

    void setup()

    return () => {
      disposed = true
      stopTransportSync?.()
      graphController.disconnectWorklet()
      source?.disconnect()
      workletNode?.disconnect()
      void audioCtx?.close()
      if (audioCtxRef.current === audioCtx) audioCtxRef.current = null
    }
  }, [graphController])

  const setEffects = useCallback((enabled: boolean) => {
    graphController.setEffects(enabled)
  }, [graphController])

  return { onWaveformBound, setEffects }
}
