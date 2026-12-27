/**
 * GraphWorklet — AudioWorkletProcessor
 *
 * Runs on the dedicated audio thread.
 *
 * All incoming messages are routed through WorkletMessageDispatcher which
 * maps each message type to a handler method on GraphWorklet.
 *
 * Messages in (main → worklet):
 *   SET_GRAPH     — new compiled graph + WASM binaries, tagged with an
 *                   optional `loadId` the worklet echoes back on every reply
 *                   about that load (omitted by older callers: replies then
 *                   carry loadId undefined)
 *   CLEAR_GRAPH   — drop the running graph (and cancel any in-flight load);
 *                   audio passes through dry until the next SET_GRAPH
 *   SET_BYPASS    — toggle raw pass-through
 *   SET_REGION_GRAPHS — like SET_GRAPH, but `regionGraphs`: one graph per
 *                   region, each bound to the region's [start, end) seconds of
 *                   the source media. Only the Editor sends it. Ranges are sorted and don't overlap; outside them
 *                   audio is dry. Replies are the same as for SET_GRAPH
 *                   (failedNodes also carry `regionIndex`)
 *   SET_TRANSPORT — where the source media is: `position` (seconds) at audio
 *                   context time `contextTime`, advancing at `rate` while
 *                   `playing`. Only region graphs read it
 *   UPDATE_PARAMS — update one node's params without recompiling. Arriving
 *                   mid-load, it is queued and applied to the new graph when
 *                   it swaps in
 *
 * Messages out (worklet → main):
 *   GRAPH_READY   — { loadId, failedNodes } new graph is instantiated and
 *                   active. `failedNodes` lists nodes whose module failed to
 *                   load ({ nodeIndex, transformId, error }); those nodes
 *                   output silence, so the caller should treat the graph as
 *                   not playable when it is non-empty
 *   MODULE_ERROR  — { loadId, transformId, error } one WASM module failed to
 *                   instantiate. Posted once per failed node, only for the
 *                   load that is still current, immediately before GRAPH_READY
 *   GRAPH_LOAD_FAILED — { loadId, error } loading threw unexpectedly; the
 *                   previous graph (if any) keeps running
 *   RUNTIME_ERROR — { loadId, ... } a WASM module trapped inside process();
 *                   the graph is retired (dry pass-through) until the next
 *                   SET_GRAPH. `loadId` is that of the graph that trapped
 *   CPU_LOAD      — throttled processing-time-vs-quantum-budget ratio
 *
 * On SET_GRAPH the worklet:
 *   1. Compiles each node's WASM module once, then instantiates it once per
 *      channel (see "Channel layout" below)
 *   2. Generates a dedicated transform function from the graph topology
 *      (no interpretation loop at runtime — flat sequential calls)
 *   3. Pre-allocates every buffer the graph needs, then atomically swaps in
 *      the new graph. A newer SET_GRAPH / CLEAR_GRAPH supersedes a load that
 *      is still instantiating: the superseded load posts nothing
 *
 * Channel layout: the node is created with GRAPH_WORKLET_NODE_OPTIONS
 * (graphWorkletNodeOptions.ts) — exactly CHANNEL_COUNT (2) channels in and
 * out, `speakers` interpretation, so a mono source arrives upmixed to L=R and
 * anything wider is downmixed by the browser before reaching process(). Each
 * channel runs through its own "lane": its own WASM instances (independent
 * linear memory, so a stateful transform such as a filter or delay keeps
 * per-channel state instead of interleaving L/R through one state), its own
 * buffers and its own feedback history. Params are shared across lanes.
 * Processing is therefore dual-mono / unlinked: a sidechain or detector port
 * sees only its own channel's signal.
 *
 * Real-time safety: process() allocates nothing. Every per-quantum buffer
 * (port mixes, node outputs, the graph output, feedback history) is created
 * once in _loadGraph, and callWasm copies through a cached Float32Array view
 * of each instance's memory instead of creating views per call.
 *
 * Fault isolation: transform-sdk builds with panic = "abort", so a panicking
 * transform traps. A trapped instance is unrecoverable (its state Mutex is
 * never unlocked), so on any exception the worklet retires the whole graph,
 * passes dry audio through, and posts RUNTIME_ERROR once — instead of letting
 * the exception escape process(), which would kill the processor for good.
 *
 * Output safety: every sample a node produces is scrubbed as it is copied out
 * of WASM memory (NaN/±Inf -> 0), so a non-finite value never reaches a
 * downstream port, a sidechain or the feedback history. The graph's final
 * output is scrubbed again (summing can overflow to Inf) and hard-clamped to
 * ±OUTPUT_CEILING; samples within the ceiling are unchanged. Node-to-node
 * signals are not clamped. The dry paths (bypass / retired graph) pass the
 * input through untouched. A transform whose *internal* state already holds
 * NaN can't be repaired from here: it stays silent until the next SET_GRAPH.
 *
 * NOTE: new Function() is used for code generation. Ensure your CSP allows
 * 'unsafe-eval' in the worker-src / script-src directives.
 */

// ─── Constants ────────────────────────────────────────────────────────────────

export const BLOCK_SIZE = 128;
// Must match GRAPH_WORKLET_NODE_OPTIONS.outputChannelCount / channelCount.
export const CHANNEL_COUNT = 2;
// Report CPU load every N quanta rather than every quantum (~370/sec at 48kHz)
// to avoid flooding the message port.
const CPU_REPORT_INTERVAL_QUANTA = 20;
// Hard ceiling on the graph's audible output (linear full scale, 0 dBFS).
export const OUTPUT_CEILING = 1;

// ─── Output safety ────────────────────────────────────────────────────────────
// Defined here rather than imported: the worklet is loaded via
// `new URL(..., import.meta.url)`, so Vite ships this file as a raw asset and
// would not bundle a relative import.

export function finiteOrZero(sample) {
  return Number.isFinite(sample) ? sample : 0;
}

// Writes the audible version of `source` into `target`: non-finite samples
// become 0, the rest are clamped to ±OUTPUT_CEILING.
export function limitInto(target, source) {
  for (let i = 0; i < BLOCK_SIZE; i++) {
    const sample = finiteOrZero(source[i]);
    target[i] = sample > OUTPUT_CEILING ? OUTPUT_CEILING
      : sample < -OUTPUT_CEILING ? -OUTPUT_CEILING
      : sample;
  }
}

// ─── Region graphs over time ──────────────────────────────────────────────────

// Width of the crossfade centred on each range boundary, so switching never
// clicks. Two adjacent ranges' gains sum to 1 across their shared boundary.
export const REGION_FADE_SECONDS = 0.005;
// Transport reports closer than this to the predicted position are jitter and
// only nudge the clock; larger differences (seek, stall) replace it.
const TRANSPORT_RESYNC_SECONDS = 0.02;

// How much of the graph bound to [start, end) is heard at media time `position` (0..1).
export function rangeGain(position, start, end) {
  const half = REGION_FADE_SECONDS / 2;
  // Nothing precedes a range that starts at 0: no fade-in there.
  const rise = start <= 0 ? 1 : (position - (start - half)) / REGION_FADE_SECONDS;
  const fall = (end + half - position) / REGION_FADE_SECONDS;
  return Math.max(0, Math.min(1, rise, fall));
}

export function transportPosition(transport, contextTime) {
  if (!transport.playing) return transport.position;
  return transport.position + (contextTime - transport.contextTime) * transport.rate;
}

export function nextTransport(previous, report) {
  if (!previous || !previous.playing || !report.playing || previous.rate !== report.rate) return report;
  const predicted = transportPosition(previous, report.contextTime);
  const error = report.position - predicted;
  if (Math.abs(error) > TRANSPORT_RESYNC_SECONDS) return report;
  return { ...report, position: predicted + error * 0.1 };
}

// ─── WorkletMessageDispatcher ─────────────────────────────────────────────────
// Routes raw port messages to typed handler methods.

class WorkletMessageDispatcher {
  constructor(port, worklet) {
    port.onmessage = ({ data }) => {
      const handler = this.handlers[data.type];
      if (handler) handler(data);
      else console.warn('[graph-worklet] Unknown message type:', data.type);
    };

    this.handlers = {
      SET_GRAPH:     (msg) => worklet.onSetGraph(msg.graph, msg.binaries, msg.loadId),
      CLEAR_GRAPH:   () => worklet.onClearGraph(),
      SET_BYPASS:    (msg) => worklet.onSetBypass(msg.bypass),
      UPDATE_PARAMS: (msg) => worklet.onUpdateParams(msg.nodeIndex, msg.params),
      SET_REGION_GRAPHS: (msg) => worklet.onSetRegionGraphs(msg.regionGraphs, msg.binaries, msg.loadId),
      SET_TRANSPORT: (msg) => worklet.onSetTransport(msg.transport),
    };
  }
}

// ─── GraphFunctionGenerator ────────────────────────────────────────────────────
// Generates a dedicated transform function from a CompiledGraph.
// Called once per SET_GRAPH — not at runtime per quantum.
//
// The generated function has the signature
//   (rawAudio, lane, params, callWasm, addInto) => Float32Array
// and writes only into buffers the lane already owns (see createLane), so it
// allocates nothing per quantum. It records the node it is about to run in
// `lane.current` so a trap can be attributed to a node.

export function generateTransformFunction(compiledGraph) {
  const { executionOrder } = compiledGraph;
  const lines = [];

  lines.push('const { instances, buffers, prev, ports, portLists, outs, output } = lane;');
  lines.push('output.fill(0);');

  for (let i = 0; i < executionOrder.length; i++) {
    const node = executionOrder[i];

    // One buffer per declared input port: each port's own sources (if any)
    // are summed together, independently of every other port's buffer — a
    // node with a Program input and a Sidechain input must not have those
    // two signals mixed into one before reaching its own process() call.
    // An unwired port's buffer is simply left zeroed (silence).
    node.inputs.forEach((bucket, j) => {
      const portBuf = `ports[${i}][${j}]`;
      bucket.forEach((src, k) => {
        let srcExpr;
        if (src.kind === 'raw') srcExpr = 'rawAudio';
        else if (src.kind === 'feedback') srcExpr = `prev[${src.bufferIndex}]`;
        else srcExpr = `buffers[${src.bufferIndex}]`;

        lines.push(k === 0 ? `${portBuf}.set(${srcExpr});` : `addInto(${portBuf}, ${srcExpr});`);
      });
    });

    lines.push(`lane.current = ${i};`);
    lines.push(`const out_${i} = outs[${i}];`);
    lines.push(`callWasm(instances[${i}], params[${i}], portLists[${i}], out_${i});`);

    // These two writes are independent, not mutually exclusive: a node can
    // hold a real buffer slot (outputBufferIndex !== -1, e.g. it has a
    // back-edge out) AND also have no forward consumer, in which case its
    // output must be written into the buffer for feedback AND summed into
    // the worklet's audible output.
    if (node.outputBufferIndex !== -1) {
      lines.push(`buffers[${node.outputBufferIndex}].set(out_${i});`);
    }
    if (node.writesToOutput) {
      lines.push(`addInto(output, out_${i});`);
    }
  }

  // Snapshot loop-edge buffers for the next quantum. Every read of prev[]
  // above has already happened, so overwriting in place is safe.
  const loopEdgeIndices = compiledGraph.feedbackBufferIndices ?? [];
  for (const idx of loopEdgeIndices) {
    lines.push(`prev[${idx}].set(buffers[${idx}]);`);
  }

  lines.push('lane.current = -1;');
  lines.push('return output;');

  return new Function(
    'rawAudio', 'lane', 'params', 'callWasm', 'addInto',
    lines.join('\n'),
  );
}

// ─── Runtime helpers (passed into the generated function) ─────────────────────

export function addInto(target, source) {
  for (let i = 0; i < BLOCK_SIZE; i++) target[i] += source[i];
}

// Pre-allocates everything one channel needs to run `compiledGraph`, so the
// generated function never allocates. `instances` are this lane's own WASM
// instances (null for a node whose module failed to load).
export function createLane(compiledGraph, instances) {
  const { executionOrder, bufferCount } = compiledGraph;
  const ports = executionOrder.map((node) =>
    node.inputs.map(() => new Float32Array(BLOCK_SIZE)),
  );
  return {
    instances,
    buffers:   Array.from({ length: bufferCount }, () => new Float32Array(BLOCK_SIZE)),
    prev:      Array.from({ length: bufferCount }, () => new Float32Array(BLOCK_SIZE)),
    ports,
    // Same Float32Array objects as `ports`, kept as the stable array callWasm
    // receives — avoids building `[port_0, port_1, ...]` every quantum.
    portLists: ports,
    outs:      executionOrder.map(() => new Float32Array(BLOCK_SIZE)),
    output:    new Float32Array(BLOCK_SIZE),
    current:   -1,
  };
}

// Returns a Float32Array view over the instance's whole linear memory,
// re-created only when memory.grow() has detached the previous buffer.
function heapFor(instance) {
  const memory = instance.exports.memory;
  let heap = instance.__heap;
  if (!heap || heap.buffer !== memory.buffer) {
    heap = new Float32Array(memory.buffer);
    instance.__heap = heap;
  }
  return heap;
}

function f32Index(ptr) {
  // alloc() hands back a *mut f32; a misaligned pointer would make the
  // index arithmetic below silently read the wrong samples.
  if (ptr & 3) throw new Error(`transform returned a misaligned f32 pointer (${ptr})`);
  return ptr >>> 2;
}

// Copies `ports` and `params` into the instance's memory, runs process(),
// and copies exactly BLOCK_SIZE samples of the result into `out`, replacing
// non-finite ones with 0 before anything can consume them. A node
// whose module failed to load (instance === null) outputs silence.
export function callWasm(instance, params, ports, out) {
  if (!instance) {
    out.fill(0);
    return;
  }
  const exp = instance.exports;
  const numInputs = ports.length;
  const inputPtr  = exp.alloc(Math.max(numInputs * BLOCK_SIZE, 1));
  const paramsPtr = exp.alloc(Math.max(params.length, 1));

  // alloc() can't grow memory with the SDK's static arena, but re-check the
  // heap after the calls anyway — it's one comparison.
  let heap = heapFor(instance);
  const inputBase = f32Index(inputPtr);
  for (let p = 0; p < numInputs; p++) heap.set(ports[p], inputBase + p * BLOCK_SIZE);
  heap.set(params, f32Index(paramsPtr));

  // ABI v2: process(samples_ptr, num_inputs, block_len, params_ptr, params_len) -> *const f32.
  // samples_ptr points at `num_inputs` contiguous BLOCK_SIZE-sample buffers,
  // one per declared input port in port_order — matches transform-sdk's
  // `Transform::process(samples: &[&[f32]], ...)` contract.
  const outPtr = exp.process(inputPtr, numInputs, BLOCK_SIZE, paramsPtr, params.length);

  // Arena is a fixed-size bump-and-wrap buffer that's never freed (see
  // transform-sdk export.rs alloc()), so the next alloc() call can overwrite
  // outPtr's bytes — copy the output out now, synchronously.
  heap = heapFor(instance);
  const outBase = f32Index(outPtr);
  for (let s = 0; s < BLOCK_SIZE; s++) out[s] = finiteOrZero(heap[outBase + s]);
}

// ─── GraphWorklet ─────────────────────────────────────────────────────────────
//
// Guarded on AudioWorkletProcessor's presence so this module can be imported
// under Vitest (plain Node, no AudioWorkletGlobalScope) to unit-test the
// generated code and runtime helpers directly — see GraphCompiler.test.ts and
// graph-worklet.test.ts. Real worklet loading (via audioWorklet.addModule)
// always runs inside AudioWorkletGlobalScope, where AudioWorkletProcessor is
// defined, so this is a no-op there.

if (typeof AudioWorkletProcessor !== 'undefined') {

const SILENCE = new Float32Array(BLOCK_SIZE);

class GraphWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this._bypass       = true;
    this._loading      = false;
    this._faulted      = false;
    // { lanes, params, transformFn, transformIds, loadId } for SET_GRAPH, or
    // { regionGraphs: [{ start, end, lanes, ..., faulted }], loadId } for
    // SET_REGION_GRAPHS
    this._runtimeGraph = null;
    this._transport    = null;
    this._loadToken    = 0;
    // UPDATE_PARAMS received while a load is in flight: nodeIndex -> params,
    // applied to the new graph when it swaps in (indices refer to it).
    this._pendingParams = new Map();
    this._quantumCount = 0;
    this._hasPerf = typeof performance !== 'undefined';

    new WorkletMessageDispatcher(this.port, this);
  }

  // ── Message handlers ────────────────────────────────────────────────────────

  onSetGraph(compiledGraph, binaries, loadId) {
    void this._loadGraph(compiledGraph, binaries, loadId);
  }

  onClearGraph() {
    // Supersede any load still instantiating so it can't swap in afterwards.
    this._loadToken++;
    this._loading = false;
    this._runtimeGraph = null;
    this._faulted = false;
    this._pendingParams.clear();
  }

  onSetBypass(bypass) {
    this._bypass = bypass;
  }

  onSetRegionGraphs(regionGraphs, binaries, loadId) {
    void this._loadRegionGraphs(regionGraphs, binaries, loadId);
  }

  // Kept across loads and clears: it describes the media, not the graph.
  onSetTransport(transport) {
    this._transport = nextTransport(this._transport, transport);
  }

  onUpdateParams(nodeIndex, params) {
    // nodeIndex refers to the graph most recently sent. While that graph is
    // still loading the running one is the *previous* graph, so the update
    // is held and applied to the new graph when it swaps in.
    if (this._loading) {
      this._pendingParams.set(nodeIndex, params);
      return;
    }
    this._applyParams(this._runtimeGraph, nodeIndex, params);
  }

  _applyParams(graph, nodeIndex, params) {
    if (!graph || !graph.params || nodeIndex < 0 || nodeIndex >= graph.params.length) return;
    const current = graph.params[nodeIndex];
    if (current.length === params.length) current.set(params);
    else graph.params[nodeIndex] = new Float32Array(params);
  }

  // ── Graph loading ────────────────────────────────────────────────────────────

  _loadGraph(compiledGraph, binaries, loadId) {
    return this._load(loadId, async (isStale) => {
      const built = await this._instantiate(compiledGraph, binaries, isStale);
      if (!built) return null;
      const { failedNodes, ...runtime } = built;
      return { runtime: { ...runtime, loadId }, failedNodes };
    });
  }

  _loadRegionGraphs(regionGraphs, binaries, loadId) {
    return this._load(loadId, async (isStale) => {
      const loaded = [];
      const failedNodes = [];
      for (let regionIndex = 0; regionIndex < regionGraphs.length; regionIndex++) {
        const { start, end, graph } = regionGraphs[regionIndex];
        const built = await this._instantiate(graph, binaries, isStale);
        if (!built) return null;
        const { failedNodes: failed, ...runtime } = built;
        for (const f of failed) failedNodes.push({ ...f, regionIndex });
        // A range whose graph can't fully load plays dry rather than silent.
        loaded.push({ ...runtime, start, end, faulted: failed.length > 0 });
      }
      return { runtime: { regionGraphs: loaded, loadId }, failedNodes };
    });
  }

  // Shared load protocol. `build` returns null once it has been superseded.
  async _load(loadId, build) {
    // A newer load may arrive while this one is still instantiating; only the
    // latest one is allowed to swap in or report anything.
    const token = ++this._loadToken;
    const isStale = () => token !== this._loadToken;
    this._loading = true;

    try {
      const built = await build(isStale);
      if (!built || isStale()) return;
      const { runtime, failedNodes } = built;

      // Atomic swap — process() kept running the old graph (if any) while this loaded.
      this._runtimeGraph = runtime;
      this._faulted      = false;
      this._loading      = false;
      for (const [nodeIndex, pending] of this._pendingParams) {
        this._applyParams(this._runtimeGraph, nodeIndex, pending);
      }
      this._pendingParams.clear();

      for (const f of failedNodes) {
        this.port.postMessage({ type: 'MODULE_ERROR', loadId, nodeIndex: f.nodeIndex, transformId: f.transformId, error: f.error });
      }
      this.port.postMessage({ type: 'GRAPH_READY', loadId, failedNodes });
    } catch (err) {
      // Never leave the worklet stuck mid-load. A superseded load stays silent.
      if (isStale()) return;
      this._loading = false;
      this.port.postMessage({ type: 'GRAPH_LOAD_FAILED', loadId, error: String(err) });
    }
  }

  async _instantiate(compiledGraph, binaries, isStale) {
    const { executionOrder } = compiledGraph;
    const laneInstances = Array.from({ length: CHANNEL_COUNT }, () => []);
    const params = [];
    const transformIds = [];
    const failedNodes = [];

    for (let nodeIndex = 0; nodeIndex < executionOrder.length; nodeIndex++) {
      const node = executionOrder[nodeIndex];
      transformIds.push(node.transformId);
      params.push(new Float32Array(node.params));

      const binary = binaries[node.transformId];
      let instances = null;
      let failure = null;
      if (!binary) {
        failure = 'Binary not provided';
      } else {
        try {
          const module = await WebAssembly.compile(binary);
          instances = [];
          for (let c = 0; c < CHANNEL_COUNT; c++) {
            instances.push(await WebAssembly.instantiate(module));
          }
        } catch (err) {
          failure = String(err);
          instances = null;
        }
      }
      if (failure !== null) {
        failedNodes.push({ nodeIndex, transformId: node.transformId, error: failure });
      }
      // Always push one entry per node (null on failure) so instances[i],
      // params[i] and executionOrder[i] stay aligned.
      for (let c = 0; c < CHANNEL_COUNT; c++) {
        laneInstances[c].push(instances ? instances[c] : null);
      }
      // Bail early once superseded: nothing from this load may be reported.
      if (isStale()) return null;
    }

    const lanes = laneInstances.map((instances) => createLane(compiledGraph, instances));
    const transformFn = generateTransformFunction(compiledGraph);
    return { lanes, params, transformFn, transformIds, failedNodes };
  }

  // ── Audio processing ─────────────────────────────────────────────────────────

  process(inputs, outputs) {
    const input  = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const graph = this._runtimeGraph;
    // A load in flight does NOT bypass: the previous graph keeps running
    // until the new one swaps in, so a reload never opens a dry gap (and
    // never resets the running graph's filter/delay state early). Bypass is
    // only for "no graph at all", a trapped graph, or the explicit toggle.
    const bypass = this._bypass || this._faulted || !graph;

    if (bypass) {
      for (let c = 0; c < output.length; c++) {
        output[c].set(input?.[c] ?? SILENCE);
      }
      return true;
    }

    const shouldReportCpu = this._hasPerf && (this._quantumCount % CPU_REPORT_INTERVAL_QUANTA === 0);
    const startTime = shouldReportCpu ? performance.now() : 0;

    if (graph.regionGraphs) {
      this._processRegionGraphs(graph.regionGraphs, input, output);
    } else {
      const channels = Math.min(output.length, graph.lanes.length);
      let c = 0;
      try {
        for (; c < channels; c++) {
          const result = graph.transformFn(
            input?.[c] ?? SILENCE, graph.lanes[c], graph.params, callWasm, addInto,
          );
          limitInto(output[c], result);
        }
      } catch (err) {
        this._faulted = true;
        this._reportTrap(graph.lanes[c], graph.transformIds, err);
        for (let ch = 0; ch < output.length; ch++) {
          output[ch].set(input?.[ch] ?? SILENCE);
        }
        return true;
      }
    }

    if (shouldReportCpu) {
      const elapsedMs = performance.now() - startTime;
      const quantumBudgetMs = (BLOCK_SIZE / sampleRate) * 1000;
      this.port.postMessage({ type: 'CPU_LOAD', value: elapsedMs / quantumBudgetMs });
    }
    this._quantumCount++;

    return true;
  }

  // Starts dry and mixes in each range this quantum touches, by its gain at
  // each sample's media time. A range that isn't heard isn't processed.
  _processRegionGraphs(regionGraphs, input, output) {
    for (let c = 0; c < output.length; c++) output[c].set(input?.[c] ?? SILENCE);
    const transport = this._transport;
    if (!transport) return;

    const first = transportPosition(transport, currentTime);
    const step = transport.playing ? transport.rate / sampleRate : 0;
    const last = first + step * (BLOCK_SIZE - 1);
    const half = REGION_FADE_SECONDS / 2;

    for (let r = 0; r < regionGraphs.length; r++) {
      const region = regionGraphs[r];
      if (region.faulted || region.start - half > last || region.end + half < first) continue;

      const channels = Math.min(output.length, region.lanes.length);
      let c = 0;
      try {
        for (; c < channels; c++) {
          const dry = input?.[c] ?? SILENCE;
          const wet = region.transformFn(dry, region.lanes[c], region.params, callWasm, addInto);
          const out = output[c];
          for (let i = 0; i < BLOCK_SIZE; i++) {
            const gain = rangeGain(first + step * i, region.start, region.end);
            if (gain === 0) continue;
            const sample = Math.max(-OUTPUT_CEILING, Math.min(OUTPUT_CEILING, finiteOrZero(wet[i])));
            out[i] += gain * (sample - dry[i]);
          }
        }
      } catch (err) {
        // Only this range's graph is retired; the others keep playing.
        region.faulted = true;
        this._reportTrap(region.lanes[c], region.transformIds, err);
        for (let ch = 0; ch < output.length; ch++) output[ch].set(input?.[ch] ?? SILENCE);
        return;
      }
    }
  }

  // A WASM trap leaves the instance unusable (see the header comment), so the
  // graph is not run again until the next load.
  _reportTrap(lane, transformIds, err) {
    const nodeIndex = lane ? lane.current : -1;
    this.port.postMessage({
      type: 'RUNTIME_ERROR',
      loadId: this._runtimeGraph ? this._runtimeGraph.loadId : undefined,
      nodeIndex,
      transformId: nodeIndex >= 0 ? transformIds[nodeIndex] : null,
      error: String(err),
    });
  }
}

registerProcessor('graph-worklet', GraphWorklet);

}
