import { describe, it, expect, beforeEach, vi } from "vitest";
// WorkletStore must be imported before WorkletController: the store creates
// the controller at module load and the controller imports the store back.
import { useWorkletStore } from "@/editor/state/WorkletStore";
import { WorkletController } from "./WorkletController";
import type { CompiledGraphResult } from "@/editor/audio/pipeline/compile-graph/compileGraph";
import { useAudioEffectsStore } from "@/editor/state/AudioEffectsStore";
import { useGraphStore } from "@/editor/state/GraphStore";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore";
import type { Graph } from "@/editor/domain/Graph/Graph";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

function fakePort() {
  return { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null };
}

function descriptor(nodeIds: number[] = []): CompiledGraphResult {
  return {
    compiledGraph: {
      executionOrder: nodeIds.map((nodeId) => ({
        nodeId, transformId: 1, params: [0], inputs: [[]], outputBufferIndex: -1, writesToOutput: true,
      })),
      bufferCount: 0,
      feedbackBufferIndices: [],
    },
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

describe("WorkletController.updateParams", () => {
  const sent = (port: ReturnType<typeof fakePort>, type: string) =>
    port.postMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === type);

  it("maps the node id to its execution index and sends UPDATE_PARAMS", () => {
    const { controller, port, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor([30, 10, 20]));
    reply({ type: "GRAPH_READY", loadId: lastLoadId(), failedNodes: [] });

    expect(controller.updateParams(20, [0.5])).toBe(true);
    expect(sent(port, "UPDATE_PARAMS")).toEqual([{ type: "UPDATE_PARAMS", nodeIndex: 2, params: [0.5] }]);
  });

  it("returns false for a node that isn't in the loaded graph, and with no graph", () => {
    const { controller, port, reply, lastLoadId } = connect();
    expect(controller.updateParams(1, [0])).toBe(false);
    controller.loadCompiledGraphToWorklet(descriptor([1]));
    reply({ type: "GRAPH_READY", loadId: lastLoadId(), failedNodes: [] });
    expect(controller.updateParams(99, [0])).toBe(false);
    expect(sent(port, "UPDATE_PARAMS")).toHaveLength(0);
  });

  it("uses the pending graph's order while a load is in flight and keeps stored params in step", () => {
    const { controller, port, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor([1, 2]));
    reply({ type: "GRAPH_READY", loadId: lastLoadId(), failedNodes: [] });

    const next = descriptor([2, 1]);
    controller.loadCompiledGraphToWorklet(next);
    expect(controller.updateParams(1, [0.9])).toBe(true);
    expect(sent(port, "UPDATE_PARAMS")[0].nodeIndex).toBe(1); // index in the new order
    expect(next.compiledGraph.executionOrder[1].params).toEqual([0.9]);
  });

  it("clearGraph forgets the graph and sends CLEAR_GRAPH", () => {
    const { controller, port, reply, lastLoadId } = connect();
    controller.loadCompiledGraphToWorklet(descriptor([1]));
    reply({ type: "GRAPH_READY", loadId: lastLoadId(), failedNodes: [] });
    controller.clearGraph();
    expect(sent(port, "CLEAR_GRAPH")).toHaveLength(1);
    expect(controller.updateParams(1, [0])).toBe(false);
  });
});

describe("WorkletController region graphs", () => {
  const definition = {
    name: "gain",
    params: [],
    ports: [
      { port_id: 1, name: "in", direction: "input", kind: "program", cardinality: "single", port_order: 0 },
      { port_id: 2, name: "out", direction: "output", kind: "program", cardinality: "single", port_order: 0 },
    ],
  } as unknown as TransformDefinition;

  function graph(id: number, wired = true): Graph {
    const node = (nodeId: number, nodeType: "source" | "default" | "sink", transformId: number | null) => ({
      id: nodeId, graphId: id, nodeType, transformId, position: { x: 0, y: 0 }, params: {}, ports: [], createdAt: new Date(),
    });
    return {
      id, regionId: id, name: "g", createdAt: new Date(), updatedAt: new Date(),
      nodes: [node(1, "source", null), node(2, "default", 7), node(3, "sink", null)],
      edges: wired
        ? [
            { id: 1, graphId: id, fromNodeId: 1, toNodeId: 2, toPortId: 1, to: "" },
            { id: 2, graphId: id, fromNodeId: 2, toNodeId: 3, fromPortId: 2, to: "" },
          ]
        : [],
    };
  }

  const timeline = [{ start: 0, end: 1, graphId: 100 }, { start: 2, end: 3, graphId: 101 }];
  const loads = (port: ReturnType<typeof fakePort>) =>
    port.postMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === "SET_REGION_GRAPHS");

  beforeEach(() => {
    useGraphStore.setState({ graphs: new Map([[100, graph(100)], [101, graph(101)]]) });
    useTransformStore.setState({ definitions: new Map([[7, definition]]) });
    useWasmBinaryStore.setState({ binaries: new Map([[7, new Uint8Array([1])]]) });
  });

  it("compiles the referenced graphs and sends them over their ranges", () => {
    const { controller, port, reply } = connect();
    controller.loadRegionGraphsToWorklet(timeline);
    const [sent] = loads(port);
    expect(sent.regionGraphs.map((r: { start: number; end: number }) => [r.start, r.end])).toEqual([[0, 1], [2, 3]]);
    expect(sent.regionGraphs[0].graph.executionOrder).toHaveLength(1);
    expect(Object.keys(sent.binaries)).toEqual(["7"]);
    expect(useWorkletStore.getState().regionGraphsActive).toBe(true);
    expect(controller.updateParams(2, [0])).toBe(false);

    reply({ type: "GRAPH_READY", loadId: sent.loadId, failedNodes: [] });
    expect(useWorkletStore.getState().graphPlaybackState.playable).toBe(true);

    controller.clearGraph();
    expect(useWorkletStore.getState().regionGraphsActive).toBe(false);
  });

  it("sends nothing while a binary is missing, and reports that it is hydrating", () => {
    useWasmBinaryStore.setState({ binaries: new Map() });
    const { controller, port } = connect();
    controller.loadRegionGraphsToWorklet(timeline);
    expect(loads(port)).toHaveLength(0);
    expect(useAudioEffectsStore.getState().runtimeStatus).toBe("hydrating");
  });

  it("leaves out and reports a graph that can't run", () => {
    useGraphStore.setState({ graphs: new Map([[100, graph(100)], [101, graph(101, false)]]) });
    const { controller, port } = connect();
    controller.loadRegionGraphsToWorklet(timeline);
    expect(loads(port)[0].regionGraphs).toHaveLength(1);
    expect(useAudioEffectsStore.getState().runtimeMessage).toContain('Region "101" plays dry');
  });
});
