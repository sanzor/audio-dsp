import { useCreatorStore } from "@/creator/state/CreatorStore";
import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import { useCompositeCanvasStore } from "@/creator/state/CompositeCanvasStore";
import { useSelectedTransformDefinition } from "@/creator/api/transform-drafts/queries";
import { useCompositePlaybackControls } from "./composite/composite-playback-controls";
import { usePrimitivePlaybackControls } from "./primitive-playback-controls";
import { PlaybackWaveform } from "./playback-waveform";
import { canShowPlaybackStripe } from "@/creator/domain/playbackStripe";

// Always-visible bottom playback stripe, sitting between CreatorWorkspace
// and CreatorStatusBar (see index.tsx). Replaces the waveform popover that
// used to hang off CreatorStatusBar's "WAVEFORM ▸/▾" toggle, and replaces
// the top-toolbar Play/Stop buttons removed from composite-canvas.tsx and
// code-editor.tsx -- this is now the one place Play/Stop lives for both
// surfaces.
//
// Hidden only in "source" input mode with no source selected. The waveform
// (and its transport) renders in source mode only; tone and microphone get
// their own preview button. Which engine Play/Stop drives depends on which surface is
// currently open -- composite (useCompositePlaybackControls, the same
// compile-and-play path composite-canvas.tsx's removed button used) or
// primitive (usePrimitivePlaybackControls, extracted from code-editor.tsx's
// former local play/stop toggle closure). Both hooks are called unconditionally (rules
// of hooks); only the one matching the open transform's kind is ever acted
// on. Stop is engine-agnostic -- it always just tears down whatever
// CreatorPlaybackStore session is running, regardless of which surface
// started it.
export function PlaybackStripe() {
  const playbackInputMode = useCreatorPlaybackStore((s) => s.playbackInputMode);
  const playbackSourceId = useCreatorPlaybackStore((s) => s.playbackSourceId);
  const playbackStatus = useCreatorPlaybackStore((s) => s.status);
  const playbackTransformId = useCreatorPlaybackStore((s) => s.playbackTransformId);
  const stopPlayback = useCreatorPlaybackStore((s) => s.stop);
  const recordingStatus = useCreatorPlaybackStore((s) => s.recordingStatus);
  const recordingError = useCreatorPlaybackStore((s) => s.recordingError);
  const startRecording = useCreatorPlaybackStore((s) => s.startRecording);
  const stopRecording = useCreatorPlaybackStore((s) => s.stopRecording);

  const selectedId = useCreatorStore((s) => s.selectedTransformId);
  const { data: definition } = useSelectedTransformDefinition(selectedId);
  const activeKind = definition?.transform_id === selectedId ? definition?.kind ?? null : null;

  const editingGraph = useCompositeCanvasStore((s) => s.editingGraph);
  const compositeControls = useCompositePlaybackControls(selectedId ?? -1);
  const primitiveControls = usePrimitivePlaybackControls(selectedId);

  if (!canShowPlaybackStripe(playbackInputMode, playbackSourceId)) return null;

  const isPlaying =
    selectedId != null && playbackTransformId === selectedId && playbackStatus !== "idle" && playbackStatus !== "error";

  const canPlay =
    activeKind === "composite"
      ? editingGraph != null && editingGraph.transformId === selectedId && editingGraph.nodes.size > 0
      : activeKind === "primitive"
        ? primitiveControls.canStartPlayback
        : false;

  const playDisabledTitle = !canPlay && activeKind === "primitive" ? primitiveControls.disabledReason : undefined;

  function handlePlay() {
    if (activeKind === "composite") compositeControls.togglePlayback();
    else if (activeKind === "primitive") primitiveControls.togglePlayback();
  }

  // A crashed transform leaves the session passing the dry input through, so
  // the preview button must still offer Stop then.
  const isSessionLive = isPlaying || (playbackStatus === "error" && playbackTransformId === selectedId);

  function handleStop() {
    stopPlayback();
  }

  return (
    <div
      className="flex items-center h-12 flex-shrink-0"
      style={{ backgroundColor: "var(--bg-darker)", borderTop: "1px solid rgba(255,255,255,0.06)" }}
    >
      <PlaybackWaveform
        isPlaying={isPlaying}
        playDisabled={!canPlay}
        playDisabledTitle={playDisabledTitle}
        onPlay={handlePlay}
        onStop={handleStop}
      />
      {playbackInputMode !== "source" && (
        <button
          className="text-[10px] px-3 py-1 rounded ml-3 disabled:opacity-40"
          style={{ border: "1px solid rgba(255,255,255,0.2)" }}
          disabled={!isSessionLive && !canPlay}
          title={!canPlay ? playDisabledTitle : undefined}
          onClick={isSessionLive ? handleStop : handlePlay}
        >
          {isSessionLive ? "Stop preview" : playbackInputMode === "tone" ? "Preview tone" : "Preview microphone"}
        </button>
      )}
      <div className="flex items-center gap-1 px-3">
        {recordingStatus === "recording" ? (
          <button className="text-[10px] px-2 py-1 rounded" style={{ color: "#ff6b6b", border: "1px solid #ff6b6b" }} onClick={stopRecording}>Stop recording</button>
        ) : (
          <>
            <button className="text-[10px] px-2 py-1 rounded disabled:opacity-40" style={{ border: "1px solid rgba(255,255,255,0.2)" }} disabled={!isPlaying} onClick={() => startRecording("dry")}>Record dry</button>
            <button className="text-[10px] px-2 py-1 rounded disabled:opacity-40" style={{ border: "1px solid rgba(255,255,255,0.2)" }} disabled={!isPlaying} onClick={() => startRecording("processed")}>Record processed</button>
          </>
        )}
        {recordingStatus === "saving" && <span className="text-[10px]">Saving…</span>}
        {recordingError && <span className="text-[10px]" style={{ color: "#ff6b6b" }}>{recordingError}</span>}
      </div>
    </div>
  );
}
