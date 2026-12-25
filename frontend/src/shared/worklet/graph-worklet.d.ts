// Ambient type declarations for graph-worklet.js's exports meant for
// non-worklet consumption: unit tests import the code generator and runtime
// helpers directly (GraphCompiler.test.ts, graph-worklet.test.ts). The
// processor itself is loaded at runtime via audioWorklet.addModule(URL) (see
// useWorkletSetup.ts / creatorTransformPlayback.ts), never imported as a
// module elsewhere.
import type { CompiledGraph } from "./compiledGraph";

export const BLOCK_SIZE: number;
export const CHANNEL_COUNT: number;
export const OUTPUT_CEILING: number;

// A node whose WASM module failed to load. The node outputs silence; `nodeIndex`
// is its position in CompiledGraph.executionOrder. Reported on GRAPH_READY.
export interface FailedNode {
  nodeIndex: number;
  transformId: number;
  error: string;
}

export interface WasmLikeInstance {
  exports: {
    memory: { buffer: ArrayBuffer };
    alloc: (len: number) => number;
    process: (
      samplesPtr: number,
      numInputs: number,
      blockLen: number,
      paramsPtr: number,
      paramsLen: number,
    ) => number;
  };
}

export interface Lane {
  instances: (WasmLikeInstance | null)[];
  buffers: Float32Array[];
  prev: Float32Array[];
  ports: Float32Array[][];
  portLists: Float32Array[][];
  outs: Float32Array[];
  output: Float32Array;
  current: number;
}

export type CallWasm = (
  instance: WasmLikeInstance | null,
  params: Float32Array,
  ports: Float32Array[],
  out: Float32Array,
) => void;

export type TransformFn = (
  rawAudio: Float32Array,
  lane: Lane,
  params: Float32Array[],
  callWasm: CallWasm,
  addInto: (target: Float32Array, source: Float32Array) => void,
) => Float32Array;

export function generateTransformFunction(compiledGraph: CompiledGraph): TransformFn;
export function createLane(
  compiledGraph: CompiledGraph,
  instances: (WasmLikeInstance | null)[],
): Lane;
export function addInto(target: Float32Array, source: Float32Array): void;
export const callWasm: CallWasm;
export function finiteOrZero(sample: number): number;
export function limitInto(target: Float32Array, source: Float32Array): void;
