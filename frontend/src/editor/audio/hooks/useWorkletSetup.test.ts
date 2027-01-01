import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type WaveSurfer from "wavesurfer.js";
// WorkletStore must be imported before anything that pulls in WorkletController.
import { useWorkletStore } from "@/editor/state/WorkletStore";
import { useAudioEffectsStore } from "@/editor/state/AudioEffectsStore";
import type { CompiledGraphResult } from "@/editor/audio/pipeline/compile-graph/compileGraph";
import { useWorkletSetup } from "./useWorkletSetup";

type Message = { type: string; bypass?: boolean };

// One port per worklet created, holding everything posted to it.
let ports: Message[][] = [];

// The media source: connected, never asserted on.
const source = { connect() {}, disconnect() {} };

class FakeNode {
  port: { onmessage: null; postMessage: (message: Message) => void };
  constructor() {
    const sent: Message[] = [];
    ports.push(sent);
    this.port = { onmessage: null, postMessage: (message) => sent.push(message) };
  }
  connect() {}
  disconnect() {}
}

class FakeAudioContext {
  state = "running";
  currentTime = 0;
  destination = {};
  audioWorklet = { addModule: async () => {} };
  createMediaElementSource = () => source;
  createAnalyser = () => ({ fftSize: 32, getFloatTimeDomainData: () => {} });
  close = async () => {};
}

const mediaElement = { paused: true, currentTime: 0, playbackRate: 1, addEventListener() {}, removeEventListener() {} };

// Connects a new worklet the way the waveform does.
async function connectWorklet(): Promise<() => void> {
  let bind!: (ws: WaveSurfer) => () => void;
  function Probe() {
    bind = useWorkletSetup().onWaveformBound;
    return null;
  }
  renderToString(createElement(Probe));
  const dispose = bind({ getMediaElement: () => mediaElement } as unknown as WaveSurfer);
  await vi.waitFor(() => expect(useWorkletStore.getState().workletConnected).toBe(true));
  return dispose;
}

const descriptor: CompiledGraphResult = {
  compiledGraph: { executionOrder: [], bufferCount: 0, feedbackBufferIndices: [] },
  resolved_binaries: {},
};

// What the worklet ends up doing with the messages it got (see process() in
// graph-worklet.js): it starts bypassed, and is dry without a graph too.
function worklet(sent: Message[] = ports[ports.length - 1]) {
  let bypass = true;
  let graph = false;
  for (const message of sent) {
    if (message.type === "SET_BYPASS") bypass = message.bypass!;
    if (message.type === "SET_GRAPH" || message.type === "SET_REGION_GRAPHS") graph = true;
    if (message.type === "CLEAR_GRAPH") graph = false;
  }
  return { bypass, wet: !bypass && graph };
}

const controller = () => useWorkletStore.getState().workletController;
const setEffects = (enabled: boolean) => useWorkletStore.getState().setEffectsEnabled(enabled);
const load = () => {
  useAudioEffectsStore.getState().setCompiledGraph(descriptor);
  controller().loadCompiledGraphToWorklet(descriptor);
};

beforeEach(() => {
  ports = [];
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeNode);
  vi.stubGlobal("window", globalThis);
  useAudioEffectsStore.getState().setCompiledGraph(null);
  setEffects(true);
});

const disposers: Array<() => void> = [];
const connect = async () => {
  const dispose = await connectWorklet();
  disposers.push(dispose);
  return dispose;
};

afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  vi.unstubAllGlobals();
});

describe("effects state in the worklet", () => {
  it("is wet when the graph is compiled after the worklet connected", async () => {
    await connect();
    expect(worklet().wet).toBe(false);
    load();
    expect(worklet().wet).toBe(true);
  });

  it("is wet when the graph was compiled before the worklet connected", async () => {
    useAudioEffectsStore.getState().setCompiledGraph(descriptor);
    await connect();
    controller().loadCompiledGraphToWorklet(descriptor);
    expect(worklet().wet).toBe(true);
  });

  it.each([true, false])("follows a toggle made before connect (effects %s)", async (enabled) => {
    setEffects(!enabled);
    setEffects(enabled);
    await connect();
    load();
    expect(worklet()).toEqual({ bypass: !enabled, wet: enabled });
  });

  it("follows every toggle made after connect, before and after the load", async () => {
    await connect();
    setEffects(false);
    load();
    expect(worklet().wet).toBe(false);
    setEffects(true);
    expect(worklet().wet).toBe(true);
    setEffects(false);
    expect(worklet().wet).toBe(false);
  });

  it("never bypasses on reload or clear, and stays dry with no graph", async () => {
    await connect();
    load();
    load();
    controller().clearGraph();
    expect(worklet()).toEqual({ bypass: false, wet: false });
    load();
    expect(ports[0].filter((m) => m.type === "SET_BYPASS" && m.bypass)).toHaveLength(0);
  });

  it("gives a re-created worklet the current state and leaves the old one alone", async () => {
    const dispose = await connect();
    load();
    dispose();
    const old = ports[0].length;
    setEffects(false);
    setEffects(true);
    setEffects(false);
    await connect();
    expect(ports[0]).toHaveLength(old);
    load();
    expect(worklet()).toEqual({ bypass: true, wet: false });
    setEffects(true);
    expect(worklet().wet).toBe(true);
  });
});
