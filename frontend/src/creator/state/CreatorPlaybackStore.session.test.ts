// Stop, Play and input switches that arrive while an earlier step is still
// pending. Runs the real store and playback class on fake Web Audio objects.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/creator/api/SourceService", () => ({ apiGetSourceAudio: vi.fn(), apiAddSourceMulti: vi.fn() }));

import { useCreatorPlaybackStore } from "./CreatorPlaybackStore";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });

let contexts: FakeAudioContext[];
let micRequests: ReturnType<typeof deferred<MediaStream>>[];

class FakeAudioContext {
  state = "running";
  sampleRate = 48000;
  destination = {};
  closed = false;
  module = deferred();
  oscillators: { stopped: boolean }[] = [];
  micSources = 0;
  audioWorklet = { addModule: () => this.module.promise };
  constructor() {
    contexts.push(this);
  }
  close = async () => {
    this.closed = true;
  };
  createAnalyser = () => ({ ...node(), fftSize: 0, getFloatTimeDomainData: vi.fn() });
  createOscillator = () => {
    const osc = { ...node(), frequency: { value: 0 }, stopped: false, start: vi.fn(), stop: () => {} };
    osc.stop = () => {
      osc.stopped = true;
    };
    this.oscillators.push(osc);
    return osc;
  };
  createMediaStreamSource = () => {
    this.micSources++;
    return node();
  };
}

class FakeWorkletNode {
  connect = vi.fn();
  disconnect = vi.fn();
  port = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage: (message: { type: string; loadId?: number }) => {
      if (message.type !== "SET_GRAPH") return;
      queueMicrotask(() =>
        this.port.onmessage?.({ data: { type: "GRAPH_READY", loadId: message.loadId, failedNodes: [] } }),
      );
    },
  };
}

function fakeStream() {
  const track = { stop: vi.fn() };
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
}

const graph = { executionOrder: [], bufferCount: 0, feedbackBufferIndices: [] };
const store = () => useCreatorPlaybackStore.getState();
const play = () => store().play(1, "key", graph, {});
const liveTones = () => contexts.filter((c) => !c.closed).flatMap((c) => c.oscillators).filter((o) => !o.stopped);

beforeEach(() => {
  contexts = [];
  micRequests = [];
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: () => {
        const request = deferred<MediaStream>();
        micRequests.push(request);
        return request.promise;
      },
    },
  });
  useCreatorPlaybackStore.setState({ playbackInputMode: "tone", playbackInputError: null, error: null });
});

afterEach(() => {
  store().stop();
  vi.unstubAllGlobals();
});

describe("while the worklet module is loading", () => {
  it("Stop ends idle with the context closed and nothing playing", async () => {
    const playing = play();
    store().stop();
    contexts[0].module.resolve();
    await flush();
    await playing;
    expect(store().status).toBe("idle");
    expect(contexts.map((c) => c.closed)).toEqual([true]);
    expect(liveTones()).toHaveLength(0);
  });

  it("two quick Plays leave exactly one context", async () => {
    void play();
    void play();
    contexts.forEach((c) => c.module.resolve());
    await flush();
    expect(contexts.filter((c) => !c.closed)).toHaveLength(1);
    expect(liveTones()).toHaveLength(1);
    expect(store().status).toBe("playing");
  });

  it("a failure in a superseded Play leaves the current one alone", async () => {
    void play();
    void play();
    contexts[1].module.resolve();
    await flush();
    contexts[0].module.reject(new Error("stale"));
    await flush();
    expect(store().status).toBe("playing");
    expect(store().error).toBeNull();
    expect(contexts.map((c) => c.closed)).toEqual([true, false]);
  });

  it("a current failure is reported and closes its context", async () => {
    const playing = play();
    contexts[0].module.reject(new Error("no worklet"));
    await playing;
    expect(store().status).toBe("error");
    expect(store().error).toBe("no worklet");
    expect(contexts[0].closed).toBe(true);
  });
});

describe("while the microphone prompt is open", () => {
  async function playUpToPrompt() {
    useCreatorPlaybackStore.setState({ playbackInputMode: "microphone" });
    const playing = play();
    contexts[0].module.resolve();
    await flush();
    expect(micRequests).toHaveLength(1);
    return playing;
  }

  it("Stop closes a stream granted afterwards", async () => {
    const playing = playUpToPrompt();
    await flush();
    store().stop();
    const { track, stream } = fakeStream();
    micRequests[0].resolve(stream);
    await playing;
    await flush();
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0].micSources).toBe(0);
    expect(store().status).toBe("idle");
  });

  it("a denial after Stop changes nothing", async () => {
    const playing = playUpToPrompt();
    await flush();
    store().stop();
    micRequests[0].reject(new Error("denied"));
    await playing;
    await flush();
    expect(store().status).toBe("idle");
    expect(store().playbackInputError).toBeNull();
    expect(liveTones()).toHaveLength(0);
  });

  it("switching to the tone plays it at once and closes the late stream", async () => {
    void playUpToPrompt();
    await flush();
    store().setPlaybackInputMode("tone");
    await flush();
    expect(store().status).toBe("playing");
    expect(liveTones()).toHaveLength(1);

    const { track, stream } = fakeStream();
    micRequests[0].resolve(stream);
    await flush();
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0].micSources).toBe(0);
    expect(liveTones()).toHaveLength(1);
  });

  it("closes the late stream after switching away while already playing", async () => {
    void play();
    contexts[0].module.resolve();
    await flush();
    store().setPlaybackInputMode("microphone");
    store().setPlaybackInputMode("tone");
    const { track, stream } = fakeStream();
    micRequests[0].resolve(stream);
    await flush();
    expect(track.stop).toHaveBeenCalled();
    expect(contexts[0].micSources).toBe(0);
    expect(liveTones()).toHaveLength(1);
  });

  it("attaches a granted stream and closes it on Stop", async () => {
    const playing = playUpToPrompt();
    await flush();
    const { track, stream } = fakeStream();
    micRequests[0].resolve(stream);
    await playing;
    await flush();
    expect(contexts[0].micSources).toBe(1);
    expect(store().status).toBe("playing");
    store().stop();
    expect(track.stop).toHaveBeenCalled();
  });
});
