import { describe, it, expect } from "vitest";
import type { Edge, Node } from "reactflow";
import { runPipeline } from "./runPipeline";
import { transformDependencies } from "./compositeDependencies";
import { FIRST_EXPANDED_NODE_ID } from "./expandComposites";
import { inHandleId, outHandleId } from "./portHandles";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { TransformPort } from "@/shared/domain/Transform/TransformPort";
import type { CompositeGraphDefinition, CompositeNode } from "@/shared/domain/Transform/CompositeGraphDefinition";

// ─── Fixtures ────────────────────────────────────────────────────────────────

function ports(inputs: string[], outputs: string[] = ["out"]): TransformPort[] {
  return [
    ...inputs.map((name) => ({ name, direction: "input" as const })),
    ...outputs.map((name) => ({ name, direction: "output" as const })),
  ].map((p, i) => ({ ...p, port_id: i, port_order: i, kind: "program" as const, cardinality: "single" as const }));
}

function primitive(id: number, name: string, inputs = ["in"]): TransformDefinition {
  return {
    transform_id: id, name, kind: "primitive", ports: ports(inputs),
    params: [{ param_id: 0, name: "amount", param_order: 0, default_value: id }],
  } as TransformDefinition;
}

const leaf = (node_id: number, transform_id: number, node_kind: "primitive" | "composite" = "primitive") =>
  ({ node_id, transform_id, node_kind, position: { x: 0, y: 0 } });
const io = (node_id: number, node_kind: "input" | "output", name: string) =>
  ({ node_id, node_kind, name, position: { x: 0, y: 0 } });
// "1.out > 2.in"; Input and Output nodes use the port name "signal".
function graphOf(nodes: CompositeNode[], ...wires: string[]): CompositeGraphDefinition {
  return {
    nodes,
    edges: wires.map((w) => {
      const [[from, fromPort], [to, toPort]] = w.split(" > ").map((end) => end.split("."));
      return { from_node_id: Number(from), from_port: fromPort, to_node_id: Number(to), to_port: toPort };
    }),
  };
}

function composite(id: number, name: string, inputs: string[], graph: CompositeGraphDefinition): TransformDefinition {
  return { transform_id: id, name, kind: "composite", ports: ports(inputs), params: [], graph_definition: graph };
}

const GAIN = 1, FILTER = 2, MIXER = 3, CHAIN = 10, MIX = 11, NESTED = 12, LOOP = 13, SPARE = 14;

const definitions = new Map<number, TransformDefinition>(
  [
    primitive(GAIN, "Gain"),
    primitive(FILTER, "Filter"),
    primitive(MIXER, "Mixer", ["a", "b"]),
    composite(CHAIN, "Chain", ["in"], graphOf(
      [io(1, "input", "in"), leaf(2, GAIN), leaf(3, FILTER), io(4, "output", "out")],
      "1.signal > 2.in", "2.out > 3.in", "3.out > 4.signal",
    )),
    composite(MIX, "Mix", ["dry", "wet"], graphOf(
      [io(1, "input", "dry"), io(2, "input", "wet"), leaf(3, MIXER), io(4, "output", "out")],
      "1.signal > 3.a", "2.signal > 3.b", "3.out > 4.signal",
    )),
    composite(NESTED, "Nested", ["in"], graphOf(
      [io(1, "input", "in"), leaf(2, CHAIN, "composite"), leaf(3, GAIN), io(4, "output", "out")],
      "1.signal > 2.in", "2.out > 3.in", "3.out > 4.signal",
    )),
    composite(LOOP, "Loop", ["in"], graphOf(
      // The return leaf comes first: the back edge must still be its own output.
      [leaf(3, GAIN), io(1, "input", "in"), leaf(2, MIXER), io(4, "output", "out")],
      "1.signal > 2.a", "2.out > 3.in", "3.out > 2.b", "2.out > 4.signal",
    )),
    composite(SPARE, "Spare", ["in"], graphOf(
      [io(1, "input", "in"), leaf(2, GAIN), leaf(3, FILTER), leaf(5, GAIN), io(4, "output", "out")],
      "1.signal > 2.in", "2.out > 4.signal", "2.out > 3.in",
    )),
  ].map((d) => [d.transform_id, d]),
);

const binaries = new Map([GAIN, FILTER, MIXER].map((id) => [id, new Uint8Array([id])]));

// Canvas graph: node 1 is the Source, node 2 the Sink, transforms from 3 on.
function canvasNode(id: number, transformId: number | null, nodeType = "default"): Node {
  return { id: String(id), position: { x: 0, y: 0 }, data: { nodeType, transformId, params: {} } };
}
const structural = [canvasNode(1, null, "source"), canvasNode(2, null, "sink")];
let edgeId = 0;
function wire(source: number, target: number, out?: number, inPort?: number): Edge {
  return {
    id: String(++edgeId), source: String(source), target: String(target),
    sourceHandle: out == null ? undefined : outHandleId(out),
    targetHandle: inPort == null ? undefined : inHandleId(inPort),
  };
}

function run(transforms: Node[], edges: Edge[], defs = definitions, bins = binaries) {
  return runPipeline({
    graphParams: { graphId: 1, nodes: [...structural, ...transforms], edges },
    binaries: bins,
    definitions: defs,
  });
}

function compiledNodes(result: ReturnType<typeof run>) {
  if (!result.ok) throw new Error(result.detail);
  return result.descriptor.compiledGraph.executionOrder;
}

const errorDetail = (result: ReturnType<typeof run>) => (result.ok ? null : result.detail);

// Source -> composite(transform id) -> Sink, using port ids from `ports()`.
const single = (transformId: number) =>
  run([canvasNode(3, transformId)], [wire(1, 3, undefined, 0), wire(3, 2, 1)]);

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("composite expansion", () => {
  it("runs a chain composite as its leaves with their default params", () => {
    const result = single(CHAIN);
    const [gain, filter] = compiledNodes(result);

    expect(gain).toMatchObject({ transformId: GAIN, params: [GAIN], inputs: [[{ kind: "raw" }]], writesToOutput: false });
    expect(filter).toMatchObject({ transformId: FILTER, params: [FILTER], writesToOutput: true });
    expect(filter.inputs).toEqual([[{ kind: "buffer", bufferIndex: gain.outputBufferIndex }]]);
    expect(gain.nodeId).toBeLessThanOrEqual(FIRST_EXPANDED_NODE_ID);
    expect(result).toMatchObject({ ok: true, transformIds: [GAIN, FILTER] });
    if (result.ok) expect(Object.keys(result.descriptor.resolved_binaries)).toEqual([String(GAIN), String(FILTER)]);
  });

  it("wires each composite input port, by name, to the leaf port it feeds", () => {
    // "wet" (port 1) comes from an editor Gain, "dry" (port 0) from the Source.
    const nodes = compiledNodes(run(
      [canvasNode(3, GAIN), canvasNode(4, MIX)],
      [wire(1, 3, undefined, 0), wire(1, 4, undefined, 0), wire(3, 4, 1, 1), wire(4, 2, 2)],
    ));
    const gain = nodes.find((n) => n.nodeId === 3)!;
    const mixer = nodes.find((n) => n.transformId === MIXER)!;

    expect(mixer.inputs).toEqual([[{ kind: "raw" }], [{ kind: "buffer", bufferIndex: gain.outputBufferIndex }]]);
    expect(gain.writesToOutput).toBe(false);
    expect(mixer.writesToOutput).toBe(true);
  });

  it("fails closed when a composite's program input is unwired", () => {
    const result = run([canvasNode(4, MIX)], [wire(1, 4, undefined, 0), wire(4, 2, 2)]);
    expect(errorDetail(result)).toBe('Mix: input "wet" not connected.');
  });

  it("gives two instances of one composite separate nodes and wiring", () => {
    const nodes = compiledNodes(run(
      [canvasNode(3, CHAIN), canvasNode(4, CHAIN)],
      [wire(1, 3, undefined, 0), wire(3, 4, 1, 0), wire(4, 2, 1)],
    ));

    expect(new Set(nodes.map((n) => n.nodeId)).size).toBe(4);
    expect(nodes.map((n) => n.transformId)).toEqual([GAIN, FILTER, GAIN, FILTER]);
    expect(nodes.map((n) => n.writesToOutput)).toEqual([false, false, false, true]);
    expect(nodes[2].inputs).toEqual([[{ kind: "buffer", bufferIndex: nodes[1].outputBufferIndex }]]);
  });

  it("leaves ordinary node ids alone", () => {
    const nodes = compiledNodes(run(
      [canvasNode(3, GAIN), canvasNode(4, CHAIN)],
      [wire(1, 3, undefined, 0), wire(3, 4, 1, 0), wire(4, 2, 1)],
    ));
    expect(nodes[0].nodeId).toBe(3);
  });

  it("expands nested composites", () => {
    const nodes = compiledNodes(single(NESTED));
    expect(nodes.map((n) => n.transformId)).toEqual([GAIN, FILTER, GAIN]);
    expect(nodes.map((n) => n.writesToOutput)).toEqual([false, false, true]);
  });

  it("drops leaves that are not on an input to output path", () => {
    const [gain, ...rest] = compiledNodes(single(SPARE));
    expect(rest).toEqual([]);
    expect(gain).toMatchObject({ transformId: GAIN, writesToOutput: true });
  });

  it("compiles a feedback cycle and hears the node wired to the output", () => {
    const result = single(LOOP);
    const nodes = compiledNodes(result);
    const mixer = nodes.find((n) => n.transformId === MIXER)!;
    const gain = nodes.find((n) => n.transformId === GAIN)!;

    expect(nodes.map((n) => n.transformId)).toEqual([MIXER, GAIN]);
    expect(mixer.inputs[1]).toEqual([{ kind: "feedback", bufferIndex: gain.outputBufferIndex }]);
    expect(mixer.writesToOutput).toBe(true);
    expect(gain.writesToOutput).toBe(false);
    if (result.ok) {
      expect(result.descriptor.compiledGraph.feedbackBufferIndices).toEqual([gain.outputBufferIndex]);
    }
  });

  it("rejects a composite that contains itself, directly or through another", () => {
    const self = (id: number, name: string, childId: number) => composite(id, name, ["in"], graphOf(
      [io(1, "input", "in"), leaf(2, childId, "composite"), io(3, "output", "out")],
      "1.signal > 2.in", "2.out > 3.signal",
    ));
    const direct = new Map([[20, self(20, "Ouro", 20)]]);
    const indirect = new Map([[21, self(21, "Ping", 22)], [22, self(22, "Pong", 21)]]);

    expect(errorDetail(run([canvasNode(3, 20)], [wire(1, 3, undefined, 0)], direct)))
      .toBe('Composite "Ouro" contains itself (Ouro -> Ouro).');
    expect(errorDetail(run([canvasNode(3, 21)], [wire(1, 3, undefined, 0)], indirect)))
      .toBe('Composite "Ping" contains itself (Ping -> Pong -> Ping).');
    expect(transformDependencies([21], indirect)).toEqual({ missingDefinitionIds: [], primitiveIds: [] });
  });

  it("rejects a composite that wires an input straight to an output", () => {
    const thru = composite(20, "Thru", ["in"], graphOf(
      [io(1, "input", "in"), io(2, "output", "out")], "1.signal > 2.signal",
    ));
    const result = run([canvasNode(3, 20)], [wire(1, 3, undefined, 0)], new Map([[20, thru]]));
    expect(result).toMatchObject({ ok: false, reason: "compile_failed" });
  });

  it("waits for the definitions of nested leaves", () => {
    const partial = new Map([[NESTED, definitions.get(NESTED)!]]);
    expect(run([canvasNode(3, NESTED)], [], partial)).toMatchObject({ ok: false, reason: "missing_definitions" });
    expect(transformDependencies([NESTED], partial)).toEqual({ missingDefinitionIds: [CHAIN, GAIN], primitiveIds: [] });
  });

  it("asks for leaf binaries only, never a composite's", () => {
    expect(transformDependencies([NESTED, MIX], definitions).primitiveIds.sort()).toEqual([GAIN, FILTER, MIXER]);
  });

  it("rejects an empty binary", () => {
    const empty = new Map([...binaries, [FILTER, new Uint8Array()]]);
    const result = run([canvasNode(3, CHAIN)], [wire(1, 3, undefined, 0), wire(3, 2, 1)], definitions, empty);
    expect(result).toMatchObject({
      ok: false, reason: "binary_load_failed", detail: 'Transform "Filter" has an empty binary.',
    });
  });
});
