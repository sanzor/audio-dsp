import { create } from "zustand";
import { CreatorTransformPlayback } from "@/creator/playback/creatorTransformPlayback";
import type { CompiledGraph } from "@/shared/worklet/compiledGraph";
import { apiGetSourceAudio } from "@/creator/api/SourceService";
import { apiAddSourceMulti } from "@/creator/api/SourceService";
import { encodeWav, interleave } from "@/shared/audio/utils";
import { loopedPosition } from "@/creator/domain/playbackStripe";

// Shared "Try it" live-audition session for the creator surface. Unpersisted
// — mirrors WorkletStore.ts's shape (a module-scope class instance held
// directly as state, no `persist` middleware) rather than CreatorStore.ts's
// persisted store, since none of this is meant to survive a reload.
//
// Raw Web Audio objects (oscillator, analysers, the rAF handle, the CPU-load
// unsubscribe fn) are module-scope `let`s, not store state — only the derived
// numbers components actually render (levels, cpu%, latency) go through
// Zustand, so subscribers re-render on data changes, not on node churn.

export type PlaybackStatus = "idle" | "loading" | "playing" | "error";

// "tone" is the original synthetic 440Hz test tone; "source" feeds
// playback from an uploaded Creator-surface signal source instead (see
// backend/domain/src/sources/source_info.rs). Selecting a source is
// possible whether or not a playback session is currently running -- if one
// is, the input is hot-swapped in place without reloading the worklet graph
// (see attachInputSource below); if not, the choice is picked up by the
// next play().
export type PlaybackInputMode = "tone" | "source" | "microphone";
export type RecordingMode = "dry" | "processed";
export type RecordingStatus = "idle" | "recording" | "saving" | "error";

export interface LevelReading {
  peak: number;
  rms: number;
}

const SILENT_LEVEL: LevelReading = { peak: 0, rms: 0 };

// Throttles both the meter-reading rate and (independently, worklet-side)
// the CPU_LOAD post rate — an un-throttled rAF loop driving Zustand `set()`
// at 60fps would force every subscriber to re-render 60 times/sec.
const METER_UPDATE_INTERVAL_MS = 1000 / 20;

const TEST_TONE_FREQUENCY_HZ = 440;
const RENDER_QUANTUM_SIZE = 128;

const playback = new CreatorTransformPlayback();

// Whatever's currently feeding inputAnalyser -- an OscillatorNode (tone
// mode) or an AudioBufferSourceNode (source mode). Both implement
// AudioScheduledSourceNode's start()/stop(), so attachInputSource can treat
// them uniformly.
let inputSourceNode: AudioNode | null = null;
let stopInputSource: (() => void) | null = null;
let inputAnalyser: AnalyserNode | null = null;
let outputAnalyser: AnalyserNode | null = null;
let inputBuffer: Float32Array | null = null;
let outputBuffer: Float32Array | null = null;
let rafHandle: number | null = null;
let lastMeterUpdate = 0;
// When the running source started, in AudioContext time, to derive the
// playback position from. Null unless an uploaded source is feeding.
let sourceClock: { startedAt: number; offset: number; duration: number } | null = null;
// Which param layout each node of the loaded graph was built from, so a value
// set for a newer layout is never pushed into an older build.
let playingParamKeys: Record<number, string> = {};
let unsubscribeCpuLoad: (() => void) | null = null;
let unsubscribeRuntimeError: (() => void) | null = null;
let mediaRecorder: MediaRecorder | null = null;
// Each counter marks what is current; whatever resumes after an await with an
// older number must not touch the session.
let session = 0; // bumped by every teardown
let inputRequest = 0; // bumped by every input change and teardown
let startRequest = 0; // bumped by every Play press and Stop
// Releases whoever is waiting on an input that has since been replaced.
let releaseInputWait: (() => void) | null = null;
// The node currently tapped for recording (inputAnalyser for "dry",
// playback.inputNode for "processed") and the recording-only passthrough
// GainNode it's routed through on its way to the MediaStreamDestination.
// Two independent reasons this indirection exists, both found live (see
// CreatorPlaybackStore's recording round-trip investigation):
//
// 1. Connecting playback.inputNode (an AudioWorkletNode) directly to a
//    MediaStreamAudioDestinationNode captures an effectively empty stream in
//    Chromium -- observed as a single ~100-byte dataavailable chunk that
//    fails decodeAudioData, even though the exact same node's audio reaches
//    audioCtx.destination/outputAnalyser correctly. Routing it through an
//    ordinary native GainNode first reliably fixes the capture. "dry" mode
//    taps a plain AnalyserNode and doesn't strictly need this, but it's
//    applied uniformly rather than branching the plumbing per mode.
// 2. Recording stop must disconnect *only the recording tap edge* --
//    AudioNode.disconnect() with no arguments tears down *every* outgoing
//    connection from the node. Calling recordingConnection.disconnect()
//    directly (the previous shape) would silently sever inputAnalyser's real
//    playback fan-out to playback.inputNode (or inputNode's fan-out to
//    audioCtx.destination/outputAnalyser) the moment any recording stopped,
//    leaving the session reporting status "playing" while no audio actually
//    reached the transform or the speakers anymore. Recording into a
//    dedicated tap node means the source node's own connection to disconnect
//    is always "source -> tap" specifically, never "source -> everything".
let recordingConnection: AudioNode | null = null;
let recordingTapNode: GainNode | null = null;

// Decoded source audio, keyed by source_id -- avoids re-fetching/re-decoding
// on every play() or input hot-swap. AudioBuffer isn't tied to the
// AudioContext that decoded it, so it's safe to reuse across playback
// sessions (each of which gets a fresh AudioContext).
const decodedSourceCache = new Map<number, AudioBuffer>();

async function getDecodedSourceBuffer(audioCtx: AudioContext, sourceId: number): Promise<AudioBuffer> {
  const cached = decodedSourceCache.get(sourceId);
  if (cached) return cached;
  const blob = await apiGetSourceAudio(sourceId);
  const arrayBuffer = await blob.arrayBuffer();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);
  decodedSourceCache.set(sourceId, decoded);
  return decoded;
}

// Builds and starts whatever should currently feed `inputAnalyser` --
// re-reads playbackInputMode/playbackSourceId from the store fresh on every
// call, so it works both for the initial connect in play() and for a live
// hot-swap triggered by setPlaybackInputMode/setPlaybackInputSource while a
// session is already running. Stops/disconnects the previous source first;
// leaves inputAnalyser itself (and its downstream connection to the worklet
// input node) untouched -- only the upstream source swaps.
// Resolves once the input is attached, or as soon as it is replaced: a
// microphone prompt may never be answered.
function attachInputSource(audioCtx: AudioContext, analyser: AnalyserNode): Promise<void> {
  releaseInputWait?.();
  const replaced = new Promise<void>((resolve) => {
    releaseInputWait = resolve;
  });
  return Promise.race([connectInputSource(audioCtx, analyser, ++inputRequest), replaced]);
}

async function connectInputSource(audioCtx: AudioContext, analyser: AnalyserNode, request: number): Promise<void> {
  stopInputSource?.();
  stopInputSource = null;
  inputSourceNode?.disconnect();
  inputSourceNode = null;
  sourceClock = null;
  useCreatorPlaybackStore.setState({ playbackPositionSeconds: null });

  const { playbackInputMode, playbackSourceId } = useCreatorPlaybackStore.getState();

  if (playbackInputMode === "source" && playbackSourceId != null) {
    try {
      const buffer = await getDecodedSourceBuffer(audioCtx, playbackSourceId);
      if (request !== inputRequest) return;
      const { playbackSourceOffsetSeconds } = useCreatorPlaybackStore.getState();
      const offset = Math.min(Math.max(playbackSourceOffsetSeconds, 0), buffer.duration);
      const bufferSource = audioCtx.createBufferSource();
      bufferSource.buffer = buffer;
      bufferSource.loop = true;
      // Judgment call (see playback-waveform.tsx/playback-transport.tsx):
      // anchor the loop at the chosen offset, not the buffer start. Web
      // Audio's default loopStart/loopEnd is [0, duration] regardless of
      // where start(when, offset) begins playing, so without this the first
      // pass plays offset..end but every subsequent pass replays the whole
      // buffer from 0 -- audibly inconsistent with "play from here". Setting
      // loopStart = offset makes every pass (first and looped) cover the
      // same offset..end tail, matching what picking a start point on the
      // waveform implies and staying consistent with what
      // setPlaybackSourceOffset produces on a live hot-swap.
      bufferSource.loopStart = offset;
      bufferSource.connect(analyser);
      bufferSource.start(0, offset);
      sourceClock = { startedAt: audioCtx.currentTime, offset, duration: buffer.duration };
      useCreatorPlaybackStore.setState({ playbackPositionSeconds: offset });
      inputSourceNode = bufferSource;
      stopInputSource = () => {
        try { bufferSource.stop(); } catch { /* already stopped */ }
      };
      useCreatorPlaybackStore.setState({ playbackInputError: null });
      return;
    } catch (err) {
      if (request !== inputRequest) return;
      // Falls back to the test tone below -- a source that fails to fetch
      // or decode must not leave the playback session silently disconnected.
      useCreatorPlaybackStore.setState({
        playbackInputError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (playbackInputMode === "microphone") {
    let stream: MediaStream | null = null;
    const closeStream = () => stream?.getTracks().forEach((track) => track.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (request !== inputRequest) return closeStream();
      const microphone = audioCtx.createMediaStreamSource(stream);
      microphone.connect(analyser);
      inputSourceNode = microphone;
      stopInputSource = closeStream;
      useCreatorPlaybackStore.setState({ playbackInputError: null });
      return;
    } catch (err) {
      closeStream();
      if (request !== inputRequest) return;
      useCreatorPlaybackStore.setState({
        playbackInputError: err instanceof Error ? err.message : "Microphone access was denied.",
      });
    }
  }

  const osc = audioCtx.createOscillator();
  osc.frequency.value = TEST_TONE_FREQUENCY_HZ;
  osc.connect(analyser);
  osc.start();
  inputSourceNode = osc;
  stopInputSource = () => {
    try { osc.stop(); } catch { /* already stopped */ }
  };
}

interface CreatorPlaybackState {
  playbackTransformId: number | null;
  // Opaque staleness key each caller builds itself — primitives use
  // `${resourceId}:${sourceCode}`, composites a stringified hash of the
  // current graph state. Keeps this store agnostic to which kind of
  // transform it's playing back.
  playbackResourceKey: string | null;
  status: PlaybackStatus;
  error: string | null;
  bypassed: boolean;
  // Param values set this session, positional in param_order, keyed by
  // primitiveParamKey / compositeParamKey. Survive stop(), so they're used
  // again on the next Play. Never saved.
  paramOverrides: Record<string, number[]>;
  // The exact CompiledGraph currently loaded into the worklet — kept around
  // so a param edit can look up its node's live executionOrder index. Null
  // whenever nothing is playing back.
  playbackGraph: CompiledGraph | null;
  inputLevel: LevelReading;
  outputLevel: LevelReading;
  cpuLoadPct: number | null;
  latencyMs: number | null;
  // Persists across play()/stop() and across switching which transform is
  // selected -- this is a session-wide choice ("what am I auditioning
  // with"), not per-transform state, matching this store's shared-session
  // framing (see the file-level doc comment above).
  playbackInputMode: PlaybackInputMode;
  playbackSourceId: number | null;
  // Where in the selected source's buffer playback starts, in seconds --
  // chosen by clicking/dragging on playback-waveform.tsx. Only meaningful in
  // "source" mode; ignored (and left as-is) in "tone" mode. Session-wide
  // like playbackInputMode/playbackSourceId above, not per-transform.
  playbackSourceOffsetSeconds: number;
  // Where the looping source currently is, updated with the meters. Null when
  // no uploaded source is playing.
  playbackPositionSeconds: number | null;
  // Set when "source" mode is selected but fetching/decoding that source's
  // audio failed -- the session falls back to the test tone rather than
  // going silent, and this surfaces why for the input selector UI.
  playbackInputError: string | null;
  recordingStatus: RecordingStatus;
  recordingError: string | null;
  recordingMode: RecordingMode | null;
  setPlaybackInputMode: (mode: PlaybackInputMode) => void;
  setPlaybackInputSource: (sourceId: number | null) => void;
  setPlaybackSourceOffset: (seconds: number) => void;
  startRecording: (mode: RecordingMode) => void;
  stopRecording: () => void;
  play: (
    transformId: number,
    resourceKey: string,
    graph: CompiledGraph,
    binaries: Record<number, Uint8Array>,
    // node_id -> the param key its starting values came from
    paramKeys?: Record<number, string>
  ) => Promise<void>;
  stop: () => void;
  // Call on a Play press before fetching anything; the returned check is false
  // once a Stop or a newer Play press has happened.
  claimStart: () => () => boolean;
  setBypass: (bypass: boolean) => void;
  // Sets one param, playing or not. `values` is the node's full current set.
  // Pushed to the worklet if that node is in the running graph (looked up
  // fresh, as disabled composite nodes are compiled out); otherwise it applies
  // on the next Play.
  setParam: (edit: {
    transformId: number;
    nodeId: number;
    paramKey: string;
    values: number[];
    index: number;
    value: number;
  }) => void;
}

function readLevel(analyser: AnalyserNode, buffer: Float32Array): LevelReading {
  analyser.getFloatTimeDomainData(buffer);
  let peak = 0;
  let sumSquares = 0;
  for (let i = 0; i < buffer.length; i++) {
    const abs = Math.abs(buffer[i]);
    if (abs > peak) peak = abs;
    sumSquares += buffer[i] * buffer[i];
  }
  return { peak, rms: Math.sqrt(sumSquares / buffer.length) };
}

// Tears down everything from a prior session — safe to call when nothing is
// running. Always runs before starting a new session (rapid transform
// switches, double-clicking Play) and on explicit Stop.
function teardownSession(): void {
  session++;
  inputRequest++;
  releaseInputWait?.();
  releaseInputWait = null;
  if (rafHandle != null) {
    cancelAnimationFrame(rafHandle);
    rafHandle = null;
  }
  sourceClock = null;
  playingParamKeys = {};
  unsubscribeCpuLoad?.();
  unsubscribeCpuLoad = null;
  unsubscribeRuntimeError?.();
  unsubscribeRuntimeError = null;

  mediaRecorder?.stop();
  mediaRecorder = null;
  // Disconnect only the recording tap edge, not every outgoing connection
  // from the shared node -- see the recordingConnection/recordingTapNode doc
  // comment above. (Harmless here even though inputAnalyser/inputNode get
  // their own full disconnect() a few lines down as part of full teardown --
  // kept precise for consistency with the onstop handler below.)
  if (recordingConnection && recordingTapNode) {
    recordingConnection.disconnect(recordingTapNode);
  }
  recordingTapNode?.disconnect();
  recordingConnection = null;
  recordingTapNode = null;
  stopInputSource?.();
  stopInputSource = null;
  inputSourceNode?.disconnect();
  inputSourceNode = null;
  inputAnalyser?.disconnect();
  inputAnalyser = null;
  outputAnalyser?.disconnect();
  outputAnalyser = null;
  inputBuffer = null;
  outputBuffer = null;

  playback.dispose();
}

export const useCreatorPlaybackStore = create<CreatorPlaybackState>()((set, get) => ({
  playbackTransformId: null,
  playbackResourceKey: null,
  status: "idle",
  error: null,
  bypassed: false,
  paramOverrides: {},
  playbackGraph: null,
  inputLevel: SILENT_LEVEL,
  outputLevel: SILENT_LEVEL,
  cpuLoadPct: null,
  latencyMs: null,
  playbackInputMode: "tone",
  playbackSourceId: null,
  playbackSourceOffsetSeconds: 0,
  playbackPositionSeconds: null,
  playbackInputError: null,
  recordingStatus: "idle",
  recordingError: null,
  recordingMode: null,

  setPlaybackInputMode: (mode) => {
    set({ playbackInputMode: mode, playbackInputError: null });
    const audioCtx = playback.audioContext;
    // Also while play() is still waiting on the first input.
    if (audioCtx && inputAnalyser) {
      void attachInputSource(audioCtx, inputAnalyser);
    }
  },

  startRecording: (mode) => {
    const audioCtx = playback.audioContext;
    const inputNode = playback.inputNode;
    if (get().status !== "playing" || !audioCtx || !inputNode || !inputAnalyser) {
      set({ recordingStatus: "error", recordingError: "Start preview playback before recording." });
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      set({ recordingStatus: "error", recordingError: "This browser does not support recording." });
      return;
    }
    const destination = audioCtx.createMediaStreamDestination();
    // Dry means the microphone/input signal before the transform; processed
    // means the worklet output after the active draft's transform chain.
    const recordingNode = mode === "dry" ? inputAnalyser : inputNode;
    // Route through a recording-only passthrough GainNode -- see the
    // recordingConnection/recordingTapNode doc comment above for why this
    // indirection is required (both the AudioWorkletNode-into-
    // MediaStreamDestination empty-capture issue and precise single-edge
    // disconnect on stop depend on it).
    const tap = audioCtx.createGain();
    tap.gain.value = 1;
    recordingNode.connect(tap);
    tap.connect(destination);
    recordingConnection = recordingNode;
    recordingTapNode = tap;
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(destination.stream);
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => set({ recordingStatus: "error", recordingError: "Recording failed." });
    recorder.onstop = async () => {
      if (recordingConnection && recordingTapNode) {
        recordingConnection.disconnect(recordingTapNode);
      }
      recordingTapNode?.disconnect();
      recordingConnection = null;
      recordingTapNode = null;
      mediaRecorder = null;
      if (chunks.length === 0) {
        set({ recordingStatus: "error", recordingError: "No audio was captured." });
        return;
      }
      set({ recordingStatus: "saving", recordingMode: mode });
      try {
        const encoded = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        const decoded = await audioCtx.decodeAudioData(await encoded.arrayBuffer());
        const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
        const wav = encodeWav(interleave(channels), decoded.sampleRate, decoded.numberOfChannels);
        const created = await apiAddSourceMulti({
          name: `recording-${new Date().toISOString().replace(/[:.]/g, "-")}`,
          extension: "wav",
          fileBlob: wav,
        });
        set({
          recordingStatus: "idle",
          recordingMode: null,
          playbackInputMode: "source",
          playbackSourceId: created.source_id,
          playbackSourceOffsetSeconds: 0,
        });
        window.dispatchEvent(new Event("creator-source-created"));
      } catch (err) {
        set({ recordingStatus: "error", recordingError: err instanceof Error ? err.message : "Could not save recording." });
      }
    };
    mediaRecorder = recorder;
    recorder.start();
    set({ recordingStatus: "recording", recordingMode: mode, recordingError: null });
  },

  stopRecording: () => {
    if (mediaRecorder?.state === "recording") mediaRecorder.stop();
  },

  setPlaybackInputSource: (sourceId) => {
    set({ playbackSourceId: sourceId, playbackSourceOffsetSeconds: 0, playbackInputError: null });
    const audioCtx = playback.audioContext;
    if (get().playbackInputMode === "source" && audioCtx && inputAnalyser) {
      void attachInputSource(audioCtx, inputAnalyser);
    }
  },

  setPlaybackSourceOffset: (seconds) => {
    set({ playbackSourceOffsetSeconds: Math.max(0, seconds) });
    const audioCtx = playback.audioContext;
    if (get().playbackInputMode === "source" && audioCtx && inputAnalyser) {
      void attachInputSource(audioCtx, inputAnalyser);
    }
  },

  play: async (transformId, resourceKey, graph, binaries, paramKeys = {}) => {
    teardownSession();
    const ownSession = session;
    playingParamKeys = paramKeys;
    set({
      status: "loading",
      error: null,
      playbackTransformId: transformId,
      playbackResourceKey: resourceKey,
      playbackGraph: graph,
      playbackPositionSeconds: null,
      bypassed: false,
      inputLevel: SILENT_LEVEL,
      outputLevel: SILENT_LEVEL,
      cpuLoadPct: null,
      latencyMs: null,
      recordingStatus: "idle",
      recordingError: null,
      recordingMode: null,
    });

    try {
      await playback.connect();
      if (ownSession !== session) return;
      // Subscribed before the graph is sent: a transform can trap on its very
      // first block. The worklet keeps running (dry pass-through) after a trap,
      // so this only surfaces the failure; Stop / Play again reloads the graph.
      unsubscribeRuntimeError = playback.onRuntimeError(({ error, loadId }) => {
        if (loadId !== playback.currentLoadId) return; // superseded load
        set({ status: "error", error: `Transform crashed during playback: ${error}` });
      });
      await playback.load(graph, binaries);
      if (ownSession !== session) return;
      // Values set while the worklet wasn't there yet to receive them.
      graph.executionOrder.forEach((node, index) => {
        const latest = get().paramOverrides[paramKeys[node.nodeId]];
        if (latest) playback.updateParams(index, latest);
      });
    } catch (err) {
      if (ownSession !== session) return;
      set({ status: "error", error: err instanceof Error ? err.message : String(err) });
      return;
    }

    const audioCtx = playback.audioContext;
    const inputNode = playback.inputNode;
    if (!audioCtx || !inputNode) {
      set({ status: "error", error: "Playback audio context unavailable." });
      return;
    }

    // Input source (test tone, or a selected uploaded source — see
    // attachInputSource) -> input meter tap -> the playback graph. The input
    // analyser sits inline (it passes audio through unchanged), so this is
    // also the real signal path feeding the transform.
    inputAnalyser = audioCtx.createAnalyser();
    inputAnalyser.fftSize = 256;
    inputBuffer = new Float32Array(inputAnalyser.fftSize);

    // Output meter tap — a dead-end fork off the playback's processed output,
    // in parallel with (not instead of) playback.load()'s own connection to
    // audioCtx.destination. Not connecting it onward is intentional: it must
    // NOT reach destination a second time, or output would double in volume.
    outputAnalyser = audioCtx.createAnalyser();
    outputAnalyser.fftSize = 256;
    outputBuffer = new Float32Array(outputAnalyser.fftSize);

    inputAnalyser.connect(inputNode);
    inputNode.connect(outputAnalyser);
    await attachInputSource(audioCtx, inputAnalyser);
    if (ownSession !== session) return;

    unsubscribeCpuLoad = playback.onCpuLoad((value) => set({ cpuLoadPct: value * 100 }));
    // Real, standard Web Audio numbers — not a measurement of the transform's
    // own algorithmic/lookahead latency, which the ABI doesn't expose.
    const latencyMs =
      ((audioCtx.baseLatency ?? 0) + (audioCtx.outputLatency ?? 0)) * 1000 +
      (RENDER_QUANTUM_SIZE / audioCtx.sampleRate) * 1000;

    // A trap reported while the input was attaching must not be overwritten.
    set(get().status === "error" ? { latencyMs } : { status: "playing", latencyMs });

    lastMeterUpdate = 0;
    const tick = (time: number) => {
      if (time - lastMeterUpdate >= METER_UPDATE_INTERVAL_MS) {
        lastMeterUpdate = time;
        if (inputAnalyser && inputBuffer && outputAnalyser && outputBuffer) {
          set({
            playbackPositionSeconds: sourceClock
              ? loopedPosition(audioCtx.currentTime - sourceClock.startedAt, sourceClock.offset, sourceClock.duration)
              : null,
            inputLevel: readLevel(inputAnalyser, inputBuffer),
            outputLevel: readLevel(outputAnalyser, outputBuffer),
          });
        }
      }
      rafHandle = requestAnimationFrame(tick);
    };
    rafHandle = requestAnimationFrame(tick);
  },

  claimStart: () => {
    const request = ++startRequest;
    return () => request === startRequest;
  },

  stop: () => {
    startRequest++;
    teardownSession();
    set({
      status: "idle",
      playbackTransformId: null,
      playbackResourceKey: null,
      bypassed: false,
      playbackGraph: null,
      playbackPositionSeconds: null,
      inputLevel: SILENT_LEVEL,
      outputLevel: SILENT_LEVEL,
      cpuLoadPct: null,
      latencyMs: null,
    });
  },

  setBypass: (bypass) => {
    playback.setBypass(bypass);
    set({ bypassed: bypass });
  },

  setParam: ({ transformId, nodeId, paramKey, values, index, value }) => {
    // An out-of-range write would leave holes that reach the worklet as NaN.
    if (index < 0 || index >= values.length) return;
    const next = values.slice();
    next[index] = value;
    set((state) => ({ paramOverrides: { ...state.paramOverrides, [paramKey]: next } }));

    const { playbackTransformId, playbackGraph } = get();
    if (playbackTransformId !== transformId || playingParamKeys[nodeId] !== paramKey) return;
    const nodeIndex = playbackGraph?.executionOrder.findIndex((n) => n.nodeId === nodeId) ?? -1;
    if (nodeIndex !== -1) playback.updateParams(nodeIndex, next);
  },
}));
