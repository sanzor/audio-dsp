import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import type { CompiledGraph } from "@/shared/worklet/compiledGraph";
import type { CompiledNode, NodeInputSource } from "@/shared/worklet/GraphCompiler";
import type { TimedGraph, Transport } from "@/shared/worklet/graph-worklet";

// Drives the real GraphWorklet processor under plain Node by stubbing the
// AudioWorkletGlobalScope pieces it touches (AudioWorkletProcessor,
// registerProcessor, sampleRate) and WebAssembly.compile/instantiate, so the
// WASM side is a hand-written fake that speaks the transform-sdk ABI:
// alloc(len) -> *mut f32 in a bump arena, process(...) -> *const f32.

const BLOCK = 128;

type Processor = {
  port: { postMessage: ReturnType<typeof vi.fn> };
  onSetGraph: (graph: CompiledGraph, binaries: Record<number, ArrayBuffer>, loadId?: number) => void;
  onClearGraph: () => void;
  onSetBypass: (bypass: boolean) => void;
  onUpdateParams: (nodeIndex: number, params: number[]) => void;
  onSetRegionGraphs: (regionGraphs: TimedGraph[], binaries: Record<number, ArrayBuffer>, loadId?: number) => void;
  onSetTransport: (transport: Transport) => void;
  process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
};

let ProcessorClass: new () => Processor;

beforeAll(async () => {
  class FakeAudioWorkletProcessor {
    port = { postMessage: vi.fn(), onmessage: null as unknown };
  }
  const g = globalThis as Record<string, unknown>;
  g.AudioWorkletProcessor = FakeAudioWorkletProcessor;
  g.sampleRate = 48000;
  g.currentTime = 0;
  g.registerProcessor = (_name: string, cls: new () => Processor) => {
    ProcessorClass = cls;
  };
  await import("./graph-worklet.js");
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ─── Fake transform-sdk module ────────────────────────────────────────────────

type ProcessFn = (inputs: Float32Array[], params: Float32Array, state: { n: number }) => number[] | Float32Array;

function fakeInstance(processFn: ProcessFn) {
  const memory = { buffer: new ArrayBuffer(1 << 16) };
  const heap = new Float32Array(memory.buffer);
  let cursor = 0;
  const state = { n: 0 };
  const alloc = (len: number) => {
    const bytes = len * 4;
    if (cursor + bytes > memory.buffer.byteLength) cursor = 0;
    const ptr = cursor;
    cursor += bytes;
    return ptr;
  };
  return {
    state,
    exports: {
      memory,
      alloc,
      process(samplesPtr: number, numInputs: number, blockLen: number, paramsPtr: number, paramsLen: number) {
        const inputs = Array.from({ length: numInputs }, (_, i) =>
          heap.slice(samplesPtr / 4 + i * blockLen, samplesPtr / 4 + (i + 1) * blockLen),
        );
        const params = heap.slice(paramsPtr / 4, paramsPtr / 4 + paramsLen);
        const result = processFn(inputs, params, state);
        const outPtr = alloc(blockLen);
        for (let s = 0; s < blockLen; s++) heap[outPtr / 4 + s] = result[s] ?? 0;
        return outPtr;
      },
    },
  };
}

// Each transformId maps to a ProcessFn; every instantiation gets fresh state
// (like a real WebAssembly.instantiate gets fresh linear memory).
function stubWasm(byTransform: Record<number, ProcessFn>) {
  const created: ReturnType<typeof fakeInstance>[] = [];
  vi.spyOn(WebAssembly, "compile").mockImplementation(async (bytes) => {
    const id = new Uint8Array(bytes as ArrayBuffer)[0];
    return { id } as unknown as WebAssembly.Module;
  });
  vi.spyOn(WebAssembly, "instantiate").mockImplementation((async (module: { id: number }) => {
    const inst = fakeInstance(byTransform[module.id]);
    created.push(inst);
    return inst;
  }) as unknown as typeof WebAssembly.instantiate);
  return created;
}

function binaryFor(transformId: number): ArrayBuffer {
  return new Uint8Array([transformId]).buffer;
}

function node(transformId: number, inputs: NodeInputSource[][], extra: Partial<CompiledNode> = {}): CompiledNode {
  return {
    nodeId: transformId,
    transformId,
    params: [],
    inputs,
    outputBufferIndex: -1,
    writesToOutput: true,
    ...extra,
  };
}

function block(value: number | ((i: number) => number)): Float32Array {
  const b = new Float32Array(BLOCK);
  for (let i = 0; i < BLOCK; i++) b[i] = typeof value === "number" ? value : value(i);
  return b;
}

function stereoOut(): Float32Array[][] {
  return [[new Float32Array(BLOCK), new Float32Array(BLOCK)]];
}

async function loadedProcessor(graph: CompiledGraph, binaries: Record<number, ArrayBuffer>) {
  const p = new ProcessorClass();
  p.onSetBypass(false);
  p.onSetGraph(graph, binaries);
  await vi.waitFor(() => {
    const types = p.port.postMessage.mock.calls.map((c) => c[0].type);
    expect(types).toContain("GRAPH_READY");
  });
  return p;
}

const gain = (factor: number): ProcessFn => (inputs) => Array.from(inputs[0], (s) => s * factor);

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("GraphWorklet stereo processing", () => {
  it("processes left and right channels independently instead of dropping the right channel", async () => {
    stubWasm({ 1: gain(2) });
    const p = await loadedProcessor(
      { executionOrder: [node(1, [[{ kind: "raw" }]])], bufferCount: 0, feedbackBufferIndices: [] },
      { 1: binaryFor(1) },
    );

    const out = stereoOut();
    p.process([[block(0.1), block(0.3)]], out);

    expect(out[0][0][0]).toBeCloseTo(0.2);
    expect(out[0][1][0]).toBeCloseTo(0.6);
  });

  it("gives each channel its own instance so stateful transforms don't interleave L/R state", async () => {
    // Counts process() calls on its own instance and outputs that count.
    const created = stubWasm({ 1: (_inputs, _params, state) => block(++state.n / 10) });
    const p = await loadedProcessor(
      { executionOrder: [node(1, [[{ kind: "raw" }]])], bufferCount: 0, feedbackBufferIndices: [] },
      { 1: binaryFor(1) },
    );

    const out = stereoOut();
    p.process([[block(0), block(0)]], out);
    p.process([[block(0), block(0)]], out);

    expect(created).toHaveLength(2);
    // With one shared instance this would read 0.3 and 0.4.
    expect(out[0][0][0]).toBeCloseTo(0.2);
    expect(out[0][1][0]).toBeCloseTo(0.2);
  });

  it("treats a disconnected input as silence instead of throwing", async () => {
    stubWasm({ 1: (inputs) => Array.from(inputs[0], (s) => s + 0.25) });
    const p = await loadedProcessor(
      { executionOrder: [node(1, [[{ kind: "raw" }]])], bufferCount: 0, feedbackBufferIndices: [] },
      { 1: binaryFor(1) },
    );

    const out = stereoOut();
    p.process([[]], out);

    expect(out[0][0][0]).toBeCloseTo(0.25);
    expect(p.port.postMessage.mock.calls.map((c) => c[0].type)).not.toContain("RUNTIME_ERROR");
  });
});

describe("GraphWorklet fault isolation", () => {
  it("retires the graph to dry pass-through and reports RUNTIME_ERROR once when a transform traps", async () => {
    stubWasm({
      1: gain(2),
      2: () => {
        throw new WebAssembly.RuntimeError("unreachable");
      },
    });
    const p = await loadedProcessor(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }]], { outputBufferIndex: 0, writesToOutput: false }),
          node(2, [[{ kind: "buffer", bufferIndex: 0 }]]),
        ],
        bufferCount: 1,
        feedbackBufferIndices: [],
      },
      { 1: binaryFor(1), 2: binaryFor(2) },
    );

    const out = stereoOut();
    expect(() => p.process([[block(0.1), block(0.3)]], out)).not.toThrow();
    p.process([[block(0.1), block(0.3)]], out);

    const errors = p.port.postMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === "RUNTIME_ERROR");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ nodeIndex: 1, transformId: 2 });
    expect(errors[0].error).toContain("unreachable");
    // Dry signal on both channels, not silence and not a half-processed block.
    expect(out[0][0][0]).toBeCloseTo(0.1);
    expect(out[0][1][0]).toBeCloseTo(0.3);
  });

  it("recovers on the next SET_GRAPH", async () => {
    let shouldTrap = true;
    stubWasm({
      1: (inputs) => {
        if (shouldTrap) throw new WebAssembly.RuntimeError("unreachable");
        return Array.from(inputs[0], (s) => s * 2);
      },
    });
    const graph: CompiledGraph = { executionOrder: [node(1, [[{ kind: "raw" }]])], bufferCount: 0, feedbackBufferIndices: [] };
    const p = await loadedProcessor(graph, { 1: binaryFor(1) });
    p.process([[block(0.1), block(0.1)]], stereoOut());

    shouldTrap = false;
    p.port.postMessage.mockClear();
    p.onSetGraph(graph, { 1: binaryFor(1) });
    await vi.waitFor(() => expect(p.port.postMessage.mock.calls.map((c) => c[0].type)).toContain("GRAPH_READY"));

    const out = stereoOut();
    p.process([[block(0.1), block(0.1)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.2);
  });

  it("keeps later nodes aligned with their own instance when an earlier binary is missing", async () => {
    stubWasm({ 2: gain(3) });
    const p = await loadedProcessor(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }]], { writesToOutput: false }),
          node(2, [[{ kind: "raw" }]]),
        ],
        bufferCount: 0,
        feedbackBufferIndices: [],
      },
      { 2: binaryFor(2) }, // transform 1's binary is missing
    );

    const out = stereoOut();
    p.process([[block(0.1), block(0.1)]], out);

    const types = p.port.postMessage.mock.calls.map((c) => c[0].type);
    expect(types).toContain("MODULE_ERROR");
    expect(types).not.toContain("RUNTIME_ERROR");
    // Node 2 still runs its own gain(3); a shifted index would run nothing.
    expect(out[0][0][0]).toBeCloseTo(0.3);
  });
});

describe("GraphWorklet real-time safety", () => {
  it("does not allocate typed arrays inside process()", async () => {
    stubWasm({ 1: gain(2), 2: gain(0.5) });
    const p = await loadedProcessor(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }, { kind: "feedback", bufferIndex: 1 }]], { outputBufferIndex: 0, writesToOutput: false }),
          node(2, [[{ kind: "buffer", bufferIndex: 0 }], []], { outputBufferIndex: 1, writesToOutput: true }),
        ],
        bufferCount: 2,
        feedbackBufferIndices: [1],
      },
      { 1: binaryFor(1), 2: binaryFor(2) },
    );
    const inputs = [[block(0.1), block(0.2)]];
    const out = stereoOut();
    p.process(inputs, out); // warm-up: caches each instance's heap view

    // The fake WASM itself allocates (heap.slice) — exclude it by only
    // counting Float32Array constructions outside its process().
    let worklet = 0;
    let insideWasm = false;
    const RealF32 = globalThis.Float32Array;
    const Counting = new Proxy(RealF32, {
      construct(target, args) {
        if (!insideWasm) worklet++;
        return Reflect.construct(target, args);
      },
    });
    globalThis.Float32Array = Counting as Float32ArrayConstructor;
    const origSlice = RealF32.prototype.slice;
    RealF32.prototype.slice = function (this: Float32Array, ...args: [number?, number?]) {
      insideWasm = true;
      try {
        return origSlice.apply(this, args);
      } finally {
        insideWasm = false;
      }
    };
    try {
      for (let q = 0; q < 10; q++) p.process(inputs, out);
    } finally {
      globalThis.Float32Array = RealF32;
      RealF32.prototype.slice = origSlice;
    }

    expect(worklet).toBe(0);
  });

  it("delays feedback by exactly one quantum and sums multiple sources into one port", async () => {
    // node 1: in = raw + feedback(node 2's previous output); node 2: identity.
    stubWasm({ 1: gain(1), 2: gain(1) });
    const p = await loadedProcessor(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }, { kind: "feedback", bufferIndex: 1 }]], { outputBufferIndex: 0, writesToOutput: false }),
          node(2, [[{ kind: "buffer", bufferIndex: 0 }]], { outputBufferIndex: 1, writesToOutput: true }),
        ],
        bufferCount: 2,
        feedbackBufferIndices: [1],
      },
      { 1: binaryFor(1), 2: binaryFor(2) },
    );

    const out = stereoOut();
    p.process([[block(0.25), block(0.25)]], out);
    expect(out[0][0][0]).toBe(0.25); // no feedback yet
    p.process([[block(0.25), block(0.25)]], out);
    expect(out[0][0][0]).toBe(0.5); // 0.25 + previous 0.25
    p.process([[block(0.25), block(0.25)]], out);
    expect(out[0][0][0]).toBe(0.75);
  });

  it("keeps separate ports separate (program and sidechain are not mixed)", async () => {
    // Outputs port0 - port1, so mixing would show up as 0.
    stubWasm({ 1: (inputs) => Array.from(inputs[0], (s, i) => s - inputs[1][i]) });
    const p = await loadedProcessor(
      {
        executionOrder: [node(1, [[{ kind: "raw" }], []])],
        bufferCount: 0,
        feedbackBufferIndices: [],
      },
      { 1: binaryFor(1) },
    );

    const out = stereoOut();
    p.process([[block(0.5), block(0.5)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.5); // unwired sidechain is silence
  });
});

// ─── Load ids, superseded loads, load failures ───────────────────────────────

function posted(p: Processor, type: string) {
  return p.port.postMessage.mock.calls.map((c) => c[0]).filter((m) => m.type === type);
}

function singleNodeGraph(transformId: number): CompiledGraph {
  return { executionOrder: [node(transformId, [[{ kind: "raw" }]])], bufferCount: 0, feedbackBufferIndices: [] };
}

describe("GraphWorklet load ids", () => {
  it("echoes loadId on GRAPH_READY with an empty failedNodes list", async () => {
    stubWasm({ 1: gain(2) });
    const p = new ProcessorClass();
    p.onSetBypass(false);
    p.onSetGraph(singleNodeGraph(1), { 1: binaryFor(1) }, 7);
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));
    expect(posted(p, "GRAPH_READY")[0]).toEqual({ type: "GRAPH_READY", loadId: 7, failedNodes: [] });
  });

  it("with overlapping SET_GRAPH, only the latest loadId reports and swaps in", async () => {
    // Hold the first load's compile open until the second has been requested.
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    vi.spyOn(WebAssembly, "compile").mockImplementation(async (bytes) => {
      const id = new Uint8Array(bytes as ArrayBuffer)[0];
      if (id === 1) await firstGate;
      return { id } as unknown as WebAssembly.Module;
    });
    vi.spyOn(WebAssembly, "instantiate").mockImplementation((async (module: { id: number }) =>
      fakeInstance(module.id === 1 ? gain(2) : gain(5))) as unknown as typeof WebAssembly.instantiate);

    const p = new ProcessorClass();
    p.onSetBypass(false);
    p.onSetGraph(singleNodeGraph(1), { 1: binaryFor(1) }, 1);
    p.onSetGraph(singleNodeGraph(2), { 2: binaryFor(2) }, 2);
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));
    releaseFirst();
    await new Promise((r) => setTimeout(r, 10));

    const ready = posted(p, "GRAPH_READY");
    expect(ready).toHaveLength(1);
    expect(ready[0].loadId).toBe(2);
    const out = stereoOut();
    p.process([[block(0.1), block(0.1)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.5); // the second graph, not the first
  });

  it("discards module errors from a superseded load", async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    vi.spyOn(WebAssembly, "compile").mockImplementation(async (bytes) => {
      const id = new Uint8Array(bytes as ArrayBuffer)[0];
      if (id === 1) {
        await firstGate;
        throw new Error("bad module 1");
      }
      return { id } as unknown as WebAssembly.Module;
    });
    vi.spyOn(WebAssembly, "instantiate").mockImplementation((async () => fakeInstance(gain(2))) as unknown as typeof WebAssembly.instantiate);

    const p = new ProcessorClass();
    p.onSetGraph(singleNodeGraph(1), { 1: binaryFor(1) }, 1);
    p.onSetGraph(singleNodeGraph(2), { 2: binaryFor(2) }, 2);
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));
    releaseFirst();
    await new Promise((r) => setTimeout(r, 10));

    expect(posted(p, "MODULE_ERROR")).toHaveLength(0);
    expect(posted(p, "GRAPH_READY")).toHaveLength(1);
  });

  it("reports failed nodes on GRAPH_READY and tags MODULE_ERROR with the loadId", async () => {
    stubWasm({ 2: gain(3) });
    const p = new ProcessorClass();
    p.onSetGraph(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }]], { writesToOutput: false }),
          node(2, [[{ kind: "raw" }]]),
        ],
        bufferCount: 0,
        feedbackBufferIndices: [],
      },
      { 2: binaryFor(2) },
      4,
    );
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));

    expect(posted(p, "GRAPH_READY")[0].failedNodes).toEqual([
      { nodeIndex: 0, transformId: 1, error: "Binary not provided" },
    ]);
    expect(posted(p, "MODULE_ERROR")[0]).toMatchObject({ loadId: 4, transformId: 1 });
  });

  it("posts GRAPH_LOAD_FAILED when loading throws, and is not left bypassed or stuck loading", async () => {
    stubWasm({ 1: gain(2) });
    const p = new ProcessorClass();
    p.onSetBypass(false);
    // A node with no `inputs` makes createLane throw after the modules load.
    const broken = { executionOrder: [{ nodeId: 1, transformId: 1, params: [], outputBufferIndex: -1, writesToOutput: true }], bufferCount: 0, feedbackBufferIndices: [] } as unknown as CompiledGraph;
    p.onSetGraph(broken, { 1: binaryFor(1) }, 3);
    await vi.waitFor(() => expect(posted(p, "GRAPH_LOAD_FAILED")).toHaveLength(1));
    expect(posted(p, "GRAPH_LOAD_FAILED")[0]).toMatchObject({ loadId: 3 });
    expect(posted(p, "GRAPH_READY")).toHaveLength(0);

    // A later good load still works.
    p.onSetGraph(singleNodeGraph(1), { 1: binaryFor(1) }, 4);
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));
    expect(posted(p, "GRAPH_READY")[0].loadId).toBe(4);
  });

  it("tags RUNTIME_ERROR with the loadId of the graph that trapped", async () => {
    stubWasm({ 1: () => { throw new WebAssembly.RuntimeError("unreachable"); } });
    const p = new ProcessorClass();
    p.onSetBypass(false);
    p.onSetGraph(singleNodeGraph(1), { 1: binaryFor(1) }, 9);
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));
    p.process([[block(0.1), block(0.1)]], stereoOut());
    expect(posted(p, "RUNTIME_ERROR")[0]).toMatchObject({ loadId: 9, transformId: 1 });
  });
});

// ─── Reloading without dry gaps, param updates, clearing ─────────────────────

const paramGain: ProcessFn = (inputs, params) => Array.from(inputs[0], (s) => s * params[0]);

function paramGraph(transformId: number, initial: number): CompiledGraph {
  return {
    executionOrder: [node(transformId, [[{ kind: "raw" }]], { params: [initial] })],
    bufferCount: 0,
    feedbackBufferIndices: [],
  };
}

// compile() for `heldId` waits on the returned release(); everything else is immediate.
function stubWasmHolding(heldId: number, byTransform: Record<number, ProcessFn>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  vi.spyOn(WebAssembly, "compile").mockImplementation(async (bytes) => {
    const id = new Uint8Array(bytes as ArrayBuffer)[0];
    if (id === heldId) await gate;
    return { id } as unknown as WebAssembly.Module;
  });
  vi.spyOn(WebAssembly, "instantiate").mockImplementation((async (module: { id: number }) =>
    fakeInstance(byTransform[module.id])) as unknown as typeof WebAssembly.instantiate);
  return release;
}

describe("GraphWorklet reload and param updates", () => {
  it("keeps the previous graph running (no dry output) while a new graph loads", async () => {
    const release = stubWasmHolding(2, { 1: gain(2), 2: gain(5) });
    const p = await loadedProcessor(singleNodeGraph(1), { 1: binaryFor(1) });

    p.onSetGraph(singleNodeGraph(2), { 2: binaryFor(2) }, 2);
    const during = stereoOut();
    p.process([[block(0.1), block(0.1)]], during);
    expect(during[0][0][0]).toBeCloseTo(0.2); // old graph's gain(2), not the dry 0.1

    release();
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY").some((m) => m.loadId === 2)).toBe(true));
    const after = stereoOut();
    p.process([[block(0.1), block(0.1)]], after);
    expect(after[0][0][0]).toBeCloseTo(0.5);
  });

  it("UPDATE_PARAMS changes the output without reloading", async () => {
    stubWasm({ 1: paramGain });
    const p = await loadedProcessor(paramGraph(1, 2), { 1: binaryFor(1) });
    const out = stereoOut();
    p.process([[block(0.1), block(0.1)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.2);

    p.onUpdateParams(0, [3]);
    p.process([[block(0.1), block(0.1)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.3);
    expect(posted(p, "GRAPH_READY")).toHaveLength(1);
  });

  it("applies an UPDATE_PARAMS sent mid-load to the new graph instead of losing it", async () => {
    const release = stubWasmHolding(2, { 1: paramGain, 2: paramGain });
    const p = await loadedProcessor(paramGraph(1, 2), { 1: binaryFor(1) });

    p.onSetGraph(paramGraph(2, 1), { 2: binaryFor(2) }, 2);
    p.onUpdateParams(0, [4]); // arrives while graph 2 is still loading
    const during = stereoOut();
    p.process([[block(0.1), block(0.1)]], during);
    expect(during[0][0][0]).toBeCloseTo(0.2); // outgoing graph untouched

    release();
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY").some((m) => m.loadId === 2)).toBe(true));
    const after = stereoOut();
    p.process([[block(0.1), block(0.1)]], after);
    expect(after[0][0][0]).toBeCloseTo(0.4); // new graph with the queued value, not its initial 1
  });

  it("CLEAR_GRAPH passes audio through dry and cancels a load in flight", async () => {
    const release = stubWasmHolding(2, { 1: gain(2), 2: gain(5) });
    const p = await loadedProcessor(singleNodeGraph(1), { 1: binaryFor(1) });

    p.onSetGraph(singleNodeGraph(2), { 2: binaryFor(2) }, 2);
    p.onClearGraph();
    const out = stereoOut();
    p.process([[block(0.1), block(0.3)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.1);
    expect(out[0][1][0]).toBeCloseTo(0.3);

    release();
    await new Promise((r) => setTimeout(r, 10));
    // The cancelled load must not swap in afterwards.
    p.process([[block(0.1), block(0.3)]], out);
    expect(out[0][0][0]).toBeCloseTo(0.1);
    expect(posted(p, "GRAPH_READY").some((m) => m.loadId === 2)).toBe(false);
  });
});

// ─── Output safety ───────────────────────────────────────────────────────────

describe("GraphWorklet output safety", () => {
  it("limitInto zeroes non-finite samples, clamps over-range ones and leaves the rest bit-identical", async () => {
    const { limitInto, finiteOrZero } = await import("./graph-worklet.js");
    const source = block(0);
    source.set([NaN, Infinity, -Infinity, 1.5, -40, 1, -1, 0.1, -0.999999, 1e-45]);
    const target = block(0.5);

    limitInto(target, source);

    expect(Array.from(target.slice(0, 7))).toEqual([0, 0, 0, 1, -1, 1, -1]);
    expect(new Uint32Array(target.buffer, 28, 3)).toEqual(new Uint32Array(source.buffer, 28, 3));
    expect([NaN, Infinity, -Infinity, 3].map(finiteOrZero)).toEqual([0, 0, 0, 3]);
  });

  it("zeroes a transform's non-finite output and clamps its over-range output", async () => {
    stubWasm({ 1: () => block((i) => [NaN, Infinity, -Infinity, 8, -8, 0.25][i] ?? 0) });
    const p = await loadedProcessor(singleNodeGraph(1), { 1: binaryFor(1) });

    const out = stereoOut();
    p.process([[block(0), block(0)]], out);

    for (const channel of out[0]) {
      expect(Array.from(channel.slice(0, 6))).toEqual([0, 0, 0, 1, -1, 0.25]);
    }
  });

  it("does not clamp node-to-node signals, only the final output", async () => {
    stubWasm({ 1: gain(8), 2: gain(0.125) });
    const p = await loadedProcessor(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }]], { outputBufferIndex: 0, writesToOutput: false }),
          node(2, [[{ kind: "buffer", bufferIndex: 0 }]]),
        ],
        bufferCount: 1,
        feedbackBufferIndices: [],
      },
      { 1: binaryFor(1), 2: binaryFor(2) },
    );

    const out = stereoOut();
    p.process([[block(0.5), block(0.5)]], out);

    expect(out[0][0][0]).toBe(0.5); // 4.0 between the nodes survived
  });

  it("zeroes a final sum that overflows to Infinity", async () => {
    stubWasm({ 1: () => block(3e38), 2: () => block(3e38) });
    const p = await loadedProcessor(
      {
        executionOrder: [node(1, [[{ kind: "raw" }]]), node(2, [[{ kind: "raw" }]])],
        bufferCount: 0,
        feedbackBufferIndices: [],
      },
      { 1: binaryFor(1), 2: binaryFor(2) },
    );

    const out = stereoOut();
    p.process([[block(0), block(0)]], out);

    expect(out[0][0][0]).toBe(0);
  });

  it("does not carry a NaN through a feedback edge into the next quantum", async () => {
    // node 1: identity over raw + feedback(node 2). node 2: identity, except
    // it emits NaN on its first quantum only.
    stubWasm({
      1: gain(1),
      2: (inputs, _params, state) => (state.n++ === 0 ? block(NaN) : inputs[0]),
    });
    const p = await loadedProcessor(
      {
        executionOrder: [
          node(1, [[{ kind: "raw" }, { kind: "feedback", bufferIndex: 1 }]], { outputBufferIndex: 0, writesToOutput: false }),
          node(2, [[{ kind: "buffer", bufferIndex: 0 }]], { outputBufferIndex: 1, writesToOutput: true }),
        ],
        bufferCount: 2,
        feedbackBufferIndices: [1],
      },
      { 1: binaryFor(1), 2: binaryFor(2) },
    );

    const out = stereoOut();
    p.process([[block(0.25), block(0.25)]], out);
    expect(out[0][0][0]).toBe(0);
    p.process([[block(0.25), block(0.25)]], out);
    expect(out[0][0][0]).toBe(0.25); // feedback contributed 0, not NaN
    p.process([[block(0.25), block(0.25)]], out);
    expect(out[0][0][0]).toBe(0.5);
  });
});

// ─── Region graphs over time ─────────────────────────────────────────────────

describe("GraphWorklet region graphs", () => {
  const single = (transformId: number): CompiledGraph => ({
    executionOrder: [node(transformId, [[{ kind: "raw" }]])], bufferCount: 0, feedbackBufferIndices: [],
  });
  const at = (position: number, playing = true): Transport => ({ position, contextTime: 0, rate: 1, playing });

  // gain(2) over [1, 2), gain(3) over [2, 3), gap, gain(4) over [5, 6).
  async function loadRegions(overrides: Record<number, ProcessFn> = {}) {
    stubWasm({ 1: gain(2), 2: gain(3), 3: gain(4), ...overrides });
    const p = new ProcessorClass();
    p.onSetBypass(false);
    p.onSetRegionGraphs(
      [
        { start: 1, end: 2, graph: single(1) },
        { start: 2, end: 3, graph: single(2) },
        { start: 5, end: 6, graph: single(3) },
      ],
      { 1: binaryFor(1), 2: binaryFor(2), 3: binaryFor(3) },
      1,
    );
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(1));
    return p;
  }

  function run(p: Processor, transport?: Transport): Float32Array {
    if (transport) p.onSetTransport(transport);
    const out = stereoOut();
    p.process([[block(0.1), block(0.1)]], out);
    return out[0][0];
  }

  it("is dry before any transport report, outside every range, and in the gap", async () => {
    const p = await loadRegions();
    expect(run(p)[0]).toBeCloseTo(0.1);
    for (const position of [0, 0.5, 4, 7]) {
      expect(run(p, at(position, false))[64]).toBeCloseTo(0.1);
    }
  });

  it("picks the range's graph after a seek into its middle, in any order", async () => {
    const p = await loadRegions();
    expect(run(p, at(5.5))[0]).toBeCloseTo(0.4);
    expect(run(p, at(1.5))[0]).toBeCloseTo(0.2);
    expect(run(p, at(2.5, false))[127]).toBeCloseTo(0.3);
  });

  it("switches inside a quantum at the boundary's sample, crossfading", async () => {
    const p = await loadRegions();
    // Sample 64 falls exactly on the range start at 1 s: half faded in there.
    const out = run(p, at(1 - 64 / 48000));
    expect(out[0]).toBeCloseTo(0.1233);
    expect(out[64]).toBeCloseTo(0.15);
    expect(out[127]).toBeCloseTo(0.1763);
    // Far enough before the boundary it is untouched.
    expect(run(p, at(1 - 0.01, false))[0]).toBeCloseTo(0.1);
  });

  it("crossfades adjacent ranges straight from one graph to the other", async () => {
    const p = await loadRegions();
    expect(run(p, at(2, false))[0]).toBeCloseTo(0.25);
  });

  it("advances with the audio clock while playing", async () => {
    const p = await loadRegions();
    p.onSetTransport({ position: 0, contextTime: -1.5, rate: 1, playing: true });
    expect(run(p)[0]).toBeCloseTo(0.2);
  });

  it("retires only the range whose transform traps", async () => {
    const p = await loadRegions({
      1: () => {
        throw new WebAssembly.RuntimeError("unreachable");
      },
    });
    expect(run(p, at(1.5, false))[0]).toBeCloseTo(0.1);
    run(p);
    expect(posted(p, "RUNTIME_ERROR")).toHaveLength(1);
    expect(run(p, at(5.5, false))[0]).toBeCloseTo(0.4);
  });

  it("is replaced by SET_GRAPH, which ignores the transport", async () => {
    const p = await loadRegions();
    p.onSetTransport(at(4, false));
    p.onSetGraph(single(1), { 1: binaryFor(1) }, 2);
    await vi.waitFor(() => expect(posted(p, "GRAPH_READY")).toHaveLength(2));
    expect(run(p)[0]).toBeCloseTo(0.2);
  });
});

describe("transport clock", () => {
  it("smooths report jitter and jumps on a seek or a state change", async () => {
    const { nextTransport } = await import("./graph-worklet.js");
    const first = { position: 1, contextTime: 0, rate: 1, playing: true };
    expect(nextTransport(first, { ...first, position: 2.01, contextTime: 1 }).position).toBeCloseTo(2.001);
    expect(nextTransport(first, { ...first, position: 5, contextTime: 1 }).position).toBe(5);
    expect(nextTransport(first, { ...first, position: 2.01, contextTime: 1, playing: false }).position).toBe(2.01);
  });
});
