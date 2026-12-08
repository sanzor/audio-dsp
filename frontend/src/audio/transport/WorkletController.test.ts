import { describe, it, expect, beforeEach, vi } from "vitest";
// WorkletStore must be imported before WorkletController: the store creates
// the controller at module load and the controller imports the store back.
import { useWorkletStore } from "@/Stores/WorkletStore";
import { WorkletController } from "./WorkletController";
import type { CompiledGraphResult } from "@/audio/pipeline/compile-graph/compileGraph";

function fakePort() {
  return { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null };
}

function descriptor(): CompiledGraphResult {
  return {
    compiledGraph: { executionOrder: [], bufferCount: 0, feedbackBufferIndices: [] },
    resolved_binaries: {},
  };
}

function connect() {
  const port = fakePort();
  const controller = new WorkletController();
  controller.connectWorklet(port as unknown as MessagePort);
  const reply = (data: unknown) => port.onmessage?.({ data });
  const lastLoadId = () => {
    const sets = port.postMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === "SET_GRAPH");
    return sets[sets.length - 1].loadId as number;
  };
  return { controller, port, reply, lastLoadId };
}

beforeEach(() => {
  useWorkletStore.setState({
    workletConnected: false,
    workletStatus: "idle",
    workletMessage: null,
    graphPlaybackState: { compiled: false, playable: false, reason: null },
  });
});

describe("WorkletController", () => {
  it("marks the graph playable when the latest load reports ready with no failures", () => {
    const { controller, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor());
    reply({ type: "GRAPH_READY", loadId: lastLoadId(), failedNodes: [] });
    expect(useWorkletStore.getState().graphPlaybackState).toMatchObject({ compiled: true, playable: true });
    expect(useWorkletStore.getState().workletStatus).toBe("ready");
  });

  it("ignores replies from a superseded load", () => {
    const { controller, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor());
    const first = lastLoadId();
    controller.loadCompiledGraphToWorklet(descriptor());
    const second = lastLoadId();
    expect(second).not.toBe(first);

    reply({ type: "GRAPH_READY", loadId: first, failedNodes: [] });
    reply({ type: "RUNTIME_ERROR", loadId: first, nodeIndex: 0, transformId: 1, error: "boom" });
    reply({ type: "GRAPH_LOAD_FAILED", loadId: first, error: "boom" });
    // Still waiting on the second load.
    expect(useWorkletStore.getState().graphPlaybackState.playable).toBe(false);
    expect(useWorkletStore.getState().workletStatus).toBe("sending");

    reply({ type: "GRAPH_READY", loadId: second, failedNodes: [] });
    expect(useWorkletStore.getState().graphPlaybackState.playable).toBe(true);
  });

  it("makes the graph unplayable when GRAPH_READY lists failed nodes", () => {
    const { controller, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor());
    reply({
      type: "GRAPH_READY",
      loadId: lastLoadId(),
      failedNodes: [{ nodeIndex: 0, transformId: 42, error: "Binary not provided" }],
    });
    const state = useWorkletStore.getState();
    expect(state.graphPlaybackState.playable).toBe(false);
    expect(state.graphPlaybackState.reason).toContain("42");
    expect(state.workletStatus).toBe("error");
  });

  it("marks the graph unplayable on GRAPH_LOAD_FAILED and on RUNTIME_ERROR for the current load", () => {
    const { controller, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor());
    reply({ type: "GRAPH_READY", loadId: lastLoadId(), failedNodes: [] });
    reply({ type: "RUNTIME_ERROR", loadId: lastLoadId(), nodeIndex: 0, transformId: 5, error: "trap" });
    expect(useWorkletStore.getState().graphPlaybackState.playable).toBe(false);
    expect(useWorkletStore.getState().graphPlaybackState.reason).toContain("crashed");

    controller.loadCompiledGraphToWorklet(descriptor());
    reply({ type: "GRAPH_LOAD_FAILED", loadId: lastLoadId(), error: "threw" });
    expect(useWorkletStore.getState().graphPlaybackState.playable).toBe(false);
    expect(useWorkletStore.getState().workletStatus).toBe("error");
  });
});
