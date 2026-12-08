import { describe, it, expect, beforeEach } from "vitest";
import { useTransformStore } from "@/Stores/TransformStore";
import type { TransformDefinition } from "@/domain/Transform/TransformDefinition";
import type { ActiveGraph, ActiveNode } from "@/domain/ActiveGraph";
import {
  compileGraph,
  compileActiveGraph,
  process as compileGraphInput,
  inputPortCountOf,
  inputPortIndexByName,
  type GraphInput,
} from "./GraphCompiler";

// The compiler takes definitions as a parameter; the tests fill them via the catalog store.
const defs = () => useTransformStore.getState().definitions;

// ─── Cycle handling, exercised through the composite preview call path ───────
//
// composite-preview-controls.ts's togglePreview() builds a GraphInput from
// the in-progress composite canvas graph (node ids, transform ids,
// inputPortCountOf/inputPortIndexByName resolved off useTransformStore
// definitions) and hands it straight to this same compileGraphInput/process
// function before sending the result to the shared preview worklet.
//
// These tests build a GraphInput the same way (composite nodes wired through
// named ports resolved off useTransformStore) with a connection that loops
// back to an earlier node.

function singleIoDefinition(transformId: number): TransformDefinition {
  return {
    transform_id: transformId,
    name: `transform-${transformId}`,
    kind: "primitive",
    ports: [
      { port_id: transformId * 10 + 1, name: "in", direction: "input", port_order: 0, kind: "program", cardinality: "single" },
      { port_id: transformId * 10 + 2, name: "out", direction: "output", port_order: 0, kind: "program", cardinality: "single" },
    ],
    params: [],
  };
}

describe("GraphCompiler cycle handling (composite preview call path)", () => {
  beforeEach(() => {
    useTransformStore.getState().clear();
    useTransformStore.getState().upsertDefinitions([1, 2, 3, 4].map(singleIoDefinition));
  });

  it("marks no back-edges and assigns no feedback buffers for an acyclic composite chain (control case)", () => {
    const graphInput: GraphInput = {
      nodes: new Map([
        [1, { id: 1, transformId: 1, params: {}, inputPortCount: inputPortCountOf(defs(), 1) }],
        [2, { id: 2, transformId: 2, params: {}, inputPortCount: inputPortCountOf(defs(), 2) }],
        [3, { id: 3, transformId: 3, params: {}, inputPortCount: inputPortCountOf(defs(), 3) }],
      ]),
      edges: new Map([
        [0, { id: 0, fromNodeId: 1, toNodeId: 2, toPortIndex: inputPortIndexByName(defs(), 2, "in") }],
        [1, { id: 1, fromNodeId: 2, toNodeId: 3, toPortIndex: inputPortIndexByName(defs(), 3, "in") }],
      ]),
    };

    const result = compileGraphInput(graphInput, defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.graph.feedbackBufferIndices).toHaveLength(0);
    expect(result.graph.executionOrder.map((n) => n.nodeId)).toEqual([1, 2, 3]);
  });

  it("WORKING CASE: back-edge source with a separate downstream sink gets a real buffer that the worklet actually writes each quantum", () => {
    // 1 -> 2 -> 3 -> 1 (closes the loop) AND 3 -> 4 (node 3 also feeds a
    // downstream sink). Node 3 has a forward outgoing edge in addition to
    // its back edge, so buildNodes() gives it a real (non -1)
    // outputBufferIndex — the generated worklet code's
    // `buffers[node.outputBufferIndex].set(out_i)` branch actually fires for
    // node 3 every quantum, so the value node 1 reads back as feedback next
    // frame is node 3's real audio, not permanent silence.
    const graphInput: GraphInput = {
      nodes: new Map([
        [1, { id: 1, transformId: 1, params: {}, inputPortCount: inputPortCountOf(defs(), 1) }],
        [2, { id: 2, transformId: 2, params: {}, inputPortCount: inputPortCountOf(defs(), 2) }],
        [3, { id: 3, transformId: 3, params: {}, inputPortCount: inputPortCountOf(defs(), 3) }],
        [4, { id: 4, transformId: 4, params: {}, inputPortCount: inputPortCountOf(defs(), 4) }],
      ]),
      edges: new Map([
        [0, { id: 0, fromNodeId: 1, toNodeId: 2, toPortIndex: inputPortIndexByName(defs(), 2, "in") }],
        [1, { id: 1, fromNodeId: 2, toNodeId: 3, toPortIndex: inputPortIndexByName(defs(), 3, "in") }],
        [2, { id: 2, fromNodeId: 3, toNodeId: 1, toPortIndex: inputPortIndexByName(defs(), 1, "in") }], // back edge, closes the loop
        [3, { id: 3, fromNodeId: 3, toNodeId: 4, toPortIndex: inputPortIndexByName(defs(), 4, "in") }], // forward, node 3's "real" downstream
      ]),
    };

    const result = compileGraphInput(graphInput, defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.graph.executionOrder).toHaveLength(4);
    expect(result.graph.executionOrder.map((n) => n.nodeId)).toEqual([1, 2, 3, 4]);
    expect(result.graph.feedbackBufferIndices.length).toBeGreaterThan(0);

    const node3 = result.graph.executionOrder.find((n) => n.nodeId === 3)!;
    expect(node3.outputBufferIndex).not.toBe(-1); // real buffer slot — the worklet will write into it
    expect(result.graph.feedbackBufferIndices).toContain(node3.outputBufferIndex);

    const node1 = result.graph.executionOrder.find((n) => n.nodeId === 1)!;
    expect(node1.inputs[0]).toContainEqual({ kind: "feedback", bufferIndex: node3.outputBufferIndex });
  });

  it("FIXED: a back-edge source with NO other outgoing edge (the loop's last/terminal node) gets its output written into both its feedback buffer AND the worklet output", () => {
    // 1 -> 2 -> 3 -> 1: the simplest, most natural cyclic composite shape —
    // a chain whose last node loops back to an earlier one, with node 3
    // ALSO acting as the composite's terminal output (it has no other
    // outgoing edge). The DFS/back-edge/topo-sort phases handle this
    // correctly (asserted below), and assignOutputBuffers() reserves a real
    // buffer index for node 3 and lists it in feedbackBufferIndices, since
    // it has hasBackOut = true.
    //
    // Previously, buildNodes() set outputBufferIndex to -1 for node 3
    // purely because it has no *forward* outgoing edge, and
    // generateTransformFunction() treated outputBufferIndex === -1 and
    // !== -1 as mutually exclusive — so node 3's real output went straight
    // into the worklet's `output` accumulator (correct, it IS the audible
    // terminal node) but was never written into the reserved feedback
    // buffer, leaving node 1's feedback read permanently silent.
    //
    // Fix: outputBufferIndex is now assigned whenever hasForwardOut ||
    // hasBackOut (real buffer whenever one is needed), and a new
    // independent `writesToOutput` flag (`!hasForwardOut`) tells the
    // worklet to *additionally* sum the node into `output` when nothing
    // downstream consumes it. Both facts can be true at once for node 3
    // here.
    const graphInput: GraphInput = {
      nodes: new Map([
        [1, { id: 1, transformId: 1, params: {}, inputPortCount: inputPortCountOf(defs(), 1) }],
        [2, { id: 2, transformId: 2, params: {}, inputPortCount: inputPortCountOf(defs(), 2) }],
        [3, { id: 3, transformId: 3, params: {}, inputPortCount: inputPortCountOf(defs(), 3) }],
      ]),
      edges: new Map([
        [0, { id: 0, fromNodeId: 1, toNodeId: 2, toPortIndex: inputPortIndexByName(defs(), 2, "in") }],
        [1, { id: 1, fromNodeId: 2, toNodeId: 3, toPortIndex: inputPortIndexByName(defs(), 3, "in") }],
        [2, { id: 2, fromNodeId: 3, toNodeId: 1, toPortIndex: inputPortIndexByName(defs(), 1, "in") }], // back edge, closes the loop
      ]),
    };

    const result = compileGraphInput(graphInput, defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Cycle detection / scheduling itself is correct: all 3 nodes scheduled,
    // node 1 first (its only incoming edge is a back-edge, so its forward
    // in-degree is 0).
    expect(result.graph.executionOrder).toHaveLength(3);
    expect(result.graph.executionOrder.map((n) => n.nodeId)).toEqual([1, 2, 3]);

    // A buffer IS reserved and flagged for feedback...
    expect(result.graph.feedbackBufferIndices).toHaveLength(1);
    const reservedFeedbackIndex = result.graph.feedbackBufferIndices[0];

    // ...and node 3 itself (the reservation's source) now gets that real
    // buffer index AND is flagged to also write to the worklet's output,
    // since it has no forward consumer.
    const node3 = result.graph.executionOrder.find((n) => n.nodeId === 3)!;
    expect(node3.outputBufferIndex).not.toBe(-1);
    expect(node3.outputBufferIndex).toBe(reservedFeedbackIndex);
    expect(node3.writesToOutput).toBe(true);

    // Node 1's feedback read points at the same reserved index that node
    // 3's compiled descriptor now actually writes to every quantum.
    const node1 = result.graph.executionOrder.find((n) => n.nodeId === 1)!;
    expect(node1.inputs[0]).toContainEqual({ kind: "feedback", bufferIndex: reservedFeedbackIndex });
  });

  it("a normal interior node (forward out, no back edge) writes only to its buffer, not to output", () => {
    // Sanity check on the other three outputBufferIndex/writesToOutput
    // combinations, using node 2 from the control-case chain (1 -> 2 -> 3):
    // node 2 has a forward outgoing edge and no back edge.
    const graphInput: GraphInput = {
      nodes: new Map([
        [1, { id: 1, transformId: 1, params: {}, inputPortCount: inputPortCountOf(defs(), 1) }],
        [2, { id: 2, transformId: 2, params: {}, inputPortCount: inputPortCountOf(defs(), 2) }],
        [3, { id: 3, transformId: 3, params: {}, inputPortCount: inputPortCountOf(defs(), 3) }],
      ]),
      edges: new Map([
        [0, { id: 0, fromNodeId: 1, toNodeId: 2, toPortIndex: inputPortIndexByName(defs(), 2, "in") }],
        [1, { id: 1, fromNodeId: 2, toNodeId: 3, toPortIndex: inputPortIndexByName(defs(), 3, "in") }],
      ]),
    };

    const result = compileGraphInput(graphInput, defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const node2 = result.graph.executionOrder.find((n) => n.nodeId === 2)!;
    expect(node2.outputBufferIndex).not.toBe(-1);
    expect(node2.writesToOutput).toBe(false);

    const node3 = result.graph.executionOrder.find((n) => n.nodeId === 3)!;
    expect(node3.outputBufferIndex).toBe(-1);
    expect(node3.writesToOutput).toBe(true);
  });
});

describe("GraphCompiler parameter order", () => {
  it("uses metadata order rather than object insertion order", () => {
    useTransformStore.getState().clear();
    useTransformStore.getState().upsertDefinition({
      ...singleIoDefinition(10),
      params: [
        { param_id: 1, name: "drive", param_order: 1, default_value: 0.5 },
        { param_id: 2, name: "mix", param_order: 0, default_value: 1 },
      ],
    });

    const graph = {
      id: 1,
      regionId: 1,
      name: "ordered params",
      nodes: new Map([[1, {
        id: 1,
        transformId: 10,
        position: { x: 0, y: 0 },
        params: { drive: 0.8, mix: 0.25 },
        binary: null,
        binaryStatus: "idle" as const,
        binaryError: null,
      }]]),
      edges: new Map(),
      // The editor's Source edge feeding the node's main input (port_id 101).
      rawInputEdges: [{ id: 1, toNodeId: 1, toPortId: 101 }],
      isDirty: false,
      enabled: true,
    };

    const compiled = compileGraph(graph, defs());
    expect(compiled?.executionOrder[0].params).toEqual([0.25, 0.8]);
  });
});

// ─── Worklet code generation ───────────────────────────────────────────────
//
// generateTransformFunction (graph-worklet.js) turns a CompiledGraph into a
// flat sequence of statements. These run the generated function for real
// against a lane from createLane and a stub callWasm that fills each node's
// output with a constant, then check where that output ended up (its buffer
// slot, the worklet output, or both). graph-worklet.js is guarded so it can
// be imported under plain Node (see the AudioWorkletProcessor presence check
// near the bottom of that file).

type WorkletModule = typeof import("../worklet/graph-worklet.js");

function runOnce(mod: WorkletModule, compiledGraph: Parameters<WorkletModule["generateTransformFunction"]>[0], fillValue: number) {
  const lane = mod.createLane(compiledGraph, compiledGraph.executionOrder.map(() => null));
  const fn = mod.generateTransformFunction(compiledGraph);
  const params = compiledGraph.executionOrder.map(() => new Float32Array(0));
  const stubCallWasm = (_i: unknown, _p: Float32Array, _ports: Float32Array[], out: Float32Array) => out.fill(fillValue);
  const output = fn(new Float32Array(mod.BLOCK_SIZE), lane, params, stubCallWasm, mod.addInto);
  return { lane, output };
}

describe("generateTransformFunction write-through codegen", () => {
  it("writes both the buffer and the output for a node with a real buffer AND no forward consumer", async () => {
    const mod = await import("../worklet/graph-worklet.js");
    const { lane, output } = runOnce(mod, {
      executionOrder: [
        { nodeId: 3, transformId: 3, params: [], inputs: [[]], outputBufferIndex: 0, writesToOutput: true },
      ],
      bufferCount: 1,
      feedbackBufferIndices: [0],
    }, 0.5);

    expect(lane.buffers[0][0]).toBe(0.5);
    expect(output[0]).toBe(0.5);
  });

  it("writes only the buffer for a node with a forward consumer and no back edge", async () => {
    const mod = await import("../worklet/graph-worklet.js");
    const { lane, output } = runOnce(mod, {
      executionOrder: [
        { nodeId: 2, transformId: 2, params: [], inputs: [[]], outputBufferIndex: 0, writesToOutput: false },
      ],
      bufferCount: 1,
      feedbackBufferIndices: [],
    }, 0.5);

    expect(lane.buffers[0][0]).toBe(0.5);
    expect(output[0]).toBe(0);
  });

  it("writes only the output for a true sink node (no buffer, no back edge)", async () => {
    const mod = await import("../worklet/graph-worklet.js");
    const { lane, output } = runOnce(mod, {
      executionOrder: [
        { nodeId: 3, transformId: 3, params: [], inputs: [[]], outputBufferIndex: -1, writesToOutput: true },
      ],
      bufferCount: 0,
      feedbackBufferIndices: [],
    }, 0.5);

    expect(lane.buffers).toHaveLength(0);
    expect(output[0]).toBe(0.5);
  });
});

// ─── Editor path: per-port routing (compileActiveGraph) ──────────────────────

// transform 20 = a "compressor": program "in" (port 201), sidechain "key" (202), output (203).
// transform 21 = a one-input effect: program "in" (211), output (212).
function twoInputDefinition(): TransformDefinition {
  return {
    transform_id: 20,
    name: "Compressor",
    kind: "primitive",
    ports: [
      { port_id: 201, name: "in", direction: "input", port_order: 0, kind: "program", cardinality: "single" },
      { port_id: 202, name: "key", direction: "input", port_order: 1, kind: "sidechain", cardinality: "single" },
      { port_id: 203, name: "out", direction: "output", port_order: 0, kind: "program", cardinality: "single" },
    ],
    params: [],
  };
}

function oneInputDefinition(): TransformDefinition {
  return {
    transform_id: 21,
    name: "Gain",
    kind: "primitive",
    ports: [
      { port_id: 211, name: "in", direction: "input", port_order: 0, kind: "program", cardinality: "single" },
      { port_id: 212, name: "out", direction: "output", port_order: 0, kind: "program", cardinality: "single" },
    ],
    params: [],
  };
}

function activeNode(id: number, transformId: number): ActiveNode {
  return { id, transformId, position: { x: 0, y: 0 }, params: {}, binary: null, binaryStatus: "idle", binaryError: null };
}

function activeGraph(
  nodes: ActiveNode[],
  edges: { id: number; fromNodeId: number; toNodeId: number; fromPortId: number; toPortId: number }[],
  rawInputEdges: { id: number; toNodeId: number; toPortId: number }[],
): ActiveGraph {
  return {
    id: 1,
    regionId: null,
    name: "g",
    nodes: new Map(nodes.map((n) => [n.id, n])),
    edges: new Map(edges.map((e) => [e.id, e])),
    rawInputEdges,
    isDirty: false,
    enabled: true,
  };
}

describe("compileActiveGraph per-port routing", () => {
  beforeEach(() => {
    useTransformStore.getState().clear();
    useTransformStore.getState().upsertDefinitions([twoInputDefinition(), oneInputDefinition()]);
  });

  it("routes each edge to the input port it targets", () => {
    // gain(1) -> compressor.in ; gain(2) -> compressor.key ; Source -> both gains
    const result = compileActiveGraph(activeGraph(
      [activeNode(1, 21), activeNode(2, 21), activeNode(3, 20)],
      [
        { id: 10, fromNodeId: 1, toNodeId: 3, fromPortId: 212, toPortId: 201 },
        { id: 11, fromNodeId: 2, toNodeId: 3, fromPortId: 212, toPortId: 202 },
      ],
      [{ id: 20, toNodeId: 1, toPortId: 211 }, { id: 21, toNodeId: 2, toPortId: 211 }],
    ), defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const order = result.graph.executionOrder;
    const comp = order.find((n) => n.nodeId === 3)!;
    const g1 = order.find((n) => n.nodeId === 1)!;
    const g2 = order.find((n) => n.nodeId === 2)!;
    expect(comp.inputs).toHaveLength(2);
    expect(comp.inputs[0]).toEqual([{ kind: "buffer", bufferIndex: g1.outputBufferIndex }]);
    expect(comp.inputs[1]).toEqual([{ kind: "buffer", bufferIndex: g2.outputBufferIndex }]);
  });

  it("routes raw input to the sidechain port its Source edge targets", () => {
    // Source -> gain -> compressor.in ; Source -> compressor.key (raw sidechain)
    const result = compileActiveGraph(activeGraph(
      [activeNode(1, 21), activeNode(3, 20)],
      [{ id: 10, fromNodeId: 1, toNodeId: 3, fromPortId: 212, toPortId: 201 }],
      [{ id: 20, toNodeId: 1, toPortId: 211 }, { id: 21, toNodeId: 3, toPortId: 202 }],
    ), defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const comp = result.graph.executionOrder.find((n) => n.nodeId === 3)!;
    expect(comp.inputs[0].some((s) => s.kind === "raw")).toBe(false); // main input is NOT fed raw
    expect(comp.inputs[1]).toEqual([{ kind: "raw" }]);
    const gain = result.graph.executionOrder.find((n) => n.nodeId === 1)!;
    expect(gain.inputs[0]).toEqual([{ kind: "raw" }]);
  });

  it("leaves an unwired sidechain port empty (silence) without failing", () => {
    const result = compileActiveGraph(activeGraph(
      [activeNode(3, 20)],
      [],
      [{ id: 20, toNodeId: 3, toPortId: 201 }],
    ), defs());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.graph.executionOrder[0].inputs).toEqual([[{ kind: "raw" }], []]);
  });

  it("fails when an edge targets a port the transform doesn't have", () => {
    const result = compileActiveGraph(activeGraph(
      [activeNode(1, 21), activeNode(3, 20)],
      [{ id: 10, fromNodeId: 1, toNodeId: 3, fromPortId: 212, toPortId: 999 }],
      [{ id: 20, toNodeId: 1, toPortId: 211 }],
    ), defs());
    expect(result).toMatchObject({ ok: false, reason: "invalid_graph" });
    expect(!result.ok && "detail" in result && result.detail).toContain("Compressor");
  });

  it("fails when a raw input edge targets an unknown port", () => {
    const result = compileActiveGraph(activeGraph(
      [activeNode(1, 21)],
      [],
      [{ id: 20, toNodeId: 1, toPortId: -1 }],
    ), defs());
    expect(result).toMatchObject({ ok: false, reason: "invalid_graph" });
  });

  it("fails with a readable message when a program port is unwired", () => {
    // Only the sidechain is wired; the main input has nothing.
    const result = compileActiveGraph(activeGraph(
      [activeNode(3, 20)],
      [],
      [{ id: 20, toNodeId: 3, toPortId: 202 }],
    ), defs());
    expect(result).toMatchObject({ ok: false, reason: "invalid_graph" });
    expect(!result.ok && "detail" in result && result.detail).toBe("Compressor: main input not connected.");
  });

  it("fails a graph with no Source edge at all (nothing feeds the head node)", () => {
    const result = compileActiveGraph(activeGraph([activeNode(1, 21)], [], []), defs());
    expect(result).toMatchObject({ ok: false, reason: "invalid_graph" });
  });

  it("reports missing definitions as a transient condition, not an invalid graph", () => {
    useTransformStore.getState().clear();
    const result = compileActiveGraph(activeGraph([activeNode(1, 21)], [], [{ id: 1, toNodeId: 1, toPortId: 211 }]), defs());
    expect(result).toMatchObject({ ok: false, reason: "missing_definitions" });
  });

  it("keeps the composite preview's legacy raw-to-port-0 rule when no raw ports are given", () => {
    const result = compileGraphInput({
      nodes: new Map([[1, { id: 1, transformId: 21, params: {}, inputPortCount: 1 }]]),
      edges: new Map(),
    }, defs());
    expect(result.ok && result.graph.executionOrder[0].inputs).toEqual([[{ kind: "raw" }]]);
  });
});
