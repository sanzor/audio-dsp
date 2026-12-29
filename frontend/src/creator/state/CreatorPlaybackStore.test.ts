import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkletRuntimeError } from "@/shared/worklet/WorkletMessageSender";

const fake = vi.hoisted(() => {
  const analyser = () => ({ fftSize: 0, connect: vi.fn(), disconnect: vi.fn(), getFloatTimeDomainData: vi.fn() });
  const oscillator = { frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  return {
    calls: [] as string[],
    oscillator,
    inputNode: { connect: vi.fn() },
    analyser,
    onError: null as ((e: WorkletRuntimeError) => void) | null,
    // What the worklet does while the graph loads.
    duringLoad: () => {},
    updateParams: vi.fn(),
  };
});

vi.mock("@/creator/api/SourceService", () => ({ apiGetSourceAudio: vi.fn(), apiAddSourceMulti: vi.fn() }));
vi.mock("@/creator/playback/creatorTransformPlayback", () => ({
  CreatorTransformPlayback: class {
    currentLoadId = 1;
    audioContext = { createAnalyser: fake.analyser, createOscillator: () => fake.oscillator, sampleRate: 48000 };
    inputNode = fake.inputNode;
    updateParams = fake.updateParams;
    connect = async () => { fake.calls.push("connect"); };
    onRuntimeError = (cb: (e: WorkletRuntimeError) => void) => {
      fake.calls.push("subscribe");
      fake.onError = cb;
      return () => {};
    };
    load = async () => { fake.calls.push("load"); fake.duringLoad(); };
    onCpuLoad = () => () => {};
    dispose = () => {};
    setBypass = () => {};
  },
}));

import { useCreatorPlaybackStore } from "./CreatorPlaybackStore";

const graph = { executionOrder: [], bufferCount: 0, feedbackBufferIndices: [] };
const node = { nodeId: -1, transformId: -1, params: [1, 2], inputs: [], outputBufferIndex: -1, writesToOutput: true };
const oneNode = { ...graph, executionOrder: [node] };
const play = () => useCreatorPlaybackStore.getState().play(1, "key", oneNode, {}, { [-1]: "1:p" });
const set = (index: number, value: number, paramKey = "1:p") =>
  useCreatorPlaybackStore.getState().setParam({ transformId: 1, nodeId: -1, paramKey, values: [1, 2], index, value });

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  fake.calls.length = 0;
  fake.duringLoad = () => {};
  vi.clearAllMocks();
  useCreatorPlaybackStore.setState({ paramOverrides: {} });
});

afterEach(() => {
  useCreatorPlaybackStore.getState().stop();
  vi.unstubAllGlobals();
});

describe("CreatorPlaybackStore", () => {
  it("subscribes to runtime errors before loading, and a trap stays visible", async () => {
    fake.duringLoad = () => fake.onError?.({ loadId: 1, nodeIndex: 0, transformId: -1, error: "unreachable" });
    await play();
    expect(fake.calls).toEqual(["connect", "subscribe", "load"]);
    expect(useCreatorPlaybackStore.getState().status).toBe("error");
  });

  it("plays the test tone into the graph in tone mode", async () => {
    await play();
    expect(useCreatorPlaybackStore.getState().status).toBe("playing");
    expect(fake.oscillator.start).toHaveBeenCalled();
  });

  it("updates params live without reloading, and never leaves holes", async () => {
    await play();
    set(1, 0.5);
    expect(fake.updateParams).toHaveBeenLastCalledWith(0, [1, 0.5]);
    set(3, 9);
    expect(useCreatorPlaybackStore.getState().paramOverrides["1:p"]).toEqual([1, 0.5]);
    expect(fake.calls.filter((c) => c === "load")).toHaveLength(1);
  });

  it("keeps a value set while stopped, without touching the worklet", () => {
    set(0, 0.25);
    expect(useCreatorPlaybackStore.getState().paramOverrides["1:p"]).toEqual([0.25, 2]);
    expect(fake.updateParams).not.toHaveBeenCalled();
  });

  it("sends a value set while the graph was loading", async () => {
    fake.duringLoad = () => set(0, 0.75);
    await play();
    expect(fake.updateParams).toHaveBeenLastCalledWith(0, [0.75, 2]);
  });

  it("does not push values for a newer param layout into the running build", async () => {
    await play();
    set(0, 0.5, "1:changed");
    expect(fake.updateParams).not.toHaveBeenCalled();
  });
});
