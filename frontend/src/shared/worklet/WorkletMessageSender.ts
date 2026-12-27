import type { CompiledGraph } from '@/shared/worklet/compiledGraph';
import type { FailedNode, TimedGraph, Transport } from '@/shared/worklet/graph-worklet';

// ─── Message types ────────────────────────────────────────────────────────────

export type WorkletInboundMessage =
  // `loadId` is echoed on every reply about this load (GRAPH_READY, MODULE_ERROR,
  // GRAPH_LOAD_FAILED, and RUNTIME_ERROR while this graph is the running one) so
  // a caller can discard replies from a superseded load. Optional for callers
  // that predate it; replies then carry loadId undefined.
  | { type: 'SET_GRAPH';     graph: CompiledGraph; binaries: Record<number, ArrayBuffer>; loadId?: number }
  | { type: 'CLEAR_GRAPH' }
  | { type: 'SET_BYPASS';    bypass: boolean }
  | { type: 'UPDATE_PARAMS'; nodeIndex: number; params: number[] }
  // Editor only: each region's graph over its time range, and the media position
  // that selects one.
  | { type: 'SET_REGION_GRAPHS'; regionGraphs: TimedGraph[]; binaries: Record<number, ArrayBuffer>; loadId?: number }
  | { type: 'SET_TRANSPORT'; transport: Transport };

export type WorkletOutboundMessage =
  | { type: 'GRAPH_READY'; loadId?: number; failedNodes: FailedNode[] }
  | { type: 'MODULE_ERROR'; loadId?: number; transformId: number; error: string }
  | { type: 'GRAPH_LOAD_FAILED'; loadId?: number; error: string }
  | { type: 'RUNTIME_ERROR'; loadId?: number; nodeIndex: number; transformId: number | null; error: string }
  | { type: 'CPU_LOAD'; value: number };

// A transform trapped inside the worklet's process(). The worklet has already
// retired the graph (dry pass-through) and stays that way until the next
// SET_GRAPH. `nodeIndex` is the position in CompiledGraph.executionOrder, or
// -1 if the failure couldn't be attributed to a node.
export interface WorkletRuntimeError {
  loadId?: number;
  nodeIndex: number;
  transformId: number | null;
  error: string;
}

// ─── Sender ───────────────────────────────────────────────────────────────────

export interface WorkletGraphReady {
  loadId?: number;
  failedNodes: FailedNode[];
}

export interface WorkletGraphLoadFailed {
  loadId?: number;
  error: string;
}

type UnsubscribeFn = () => void;
type HandlerSet     = Set<(data: WorkletOutboundMessage) => void>;

export class WorkletMessageSender {
  private handlers = new Map<string, HandlerSet>();
  private nextLoadId = 1;

  constructor(private port: MessagePort) {
    port.onmessage = ({ data }: MessageEvent<WorkletOutboundMessage>) => {
      this.handlers.get(data.type)?.forEach((cb) => cb(data));
    };
  }

  // ── Outbound (main → worklet) ──────────────────────────────────────────────

  // Returns the loadId this load was tagged with.
  sendGraph(graph: CompiledGraph, binaries: Record<number, Uint8Array>): number {
    return this.sendLoad({ type: 'SET_GRAPH', graph }, binaries);
  }

  sendRegionGraphs(regionGraphs: TimedGraph[], binaries: Record<number, Uint8Array>): number {
    return this.sendLoad({ type: 'SET_REGION_GRAPHS', regionGraphs }, binaries);
  }

  sendTransport(transport: Transport): void {
    const message: WorkletInboundMessage = { type: 'SET_TRANSPORT', transport };
    this.port.postMessage(message);
  }

  private sendLoad(
    body: { type: 'SET_GRAPH'; graph: CompiledGraph } | { type: 'SET_REGION_GRAPHS'; regionGraphs: TimedGraph[] },
    binaries: Record<number, Uint8Array>,
  ): number {
    const loadId = this.nextLoadId++;
    const transferableBinaries: Record<number, ArrayBuffer> = {};
    const transfers: ArrayBuffer[] = [];

    for (const [id, bin] of Object.entries(binaries)) {
      const copy = bin.slice().buffer;
      transferableBinaries[Number(id)] = copy;
      transfers.push(copy);
    }

    const message: WorkletInboundMessage = {
      ...body,
      binaries: transferableBinaries,
      loadId,
    };
    this.port.postMessage(message, transfers);
    return loadId;
  }

  sendClearGraph(): void {
    const message: WorkletInboundMessage = { type: 'CLEAR_GRAPH' };
    this.port.postMessage(message);
  }

  sendBypass(bypass: boolean): void {
    const message: WorkletInboundMessage = { type: 'SET_BYPASS', bypass };
    this.port.postMessage(message);
  }

  sendUpdateParams(nodeIndex: number, params: number[]): void {
    const message: WorkletInboundMessage = { type: 'UPDATE_PARAMS', nodeIndex, params };
    this.port.postMessage(message);
  }

  // ── Inbound (worklet → main) ───────────────────────────────────────────────

  onGraphReady(cb: (ready: WorkletGraphReady) => void): UnsubscribeFn {
    return this.subscribe('GRAPH_READY', (data) => {
      if (data.type === 'GRAPH_READY') cb({ loadId: data.loadId, failedNodes: data.failedNodes ?? [] });
    });
  }

  onModuleError(cb: (transformId: number, error: string, loadId?: number) => void): UnsubscribeFn {
    return this.subscribe('MODULE_ERROR', (data) => {
      if (data.type === 'MODULE_ERROR') cb(data.transformId, data.error, data.loadId);
    });
  }

  onGraphLoadFailed(cb: (failed: WorkletGraphLoadFailed) => void): UnsubscribeFn {
    return this.subscribe('GRAPH_LOAD_FAILED', (data) => {
      if (data.type === 'GRAPH_LOAD_FAILED') cb({ loadId: data.loadId, error: data.error });
    });
  }

  onRuntimeError(cb: (error: WorkletRuntimeError) => void): UnsubscribeFn {
    return this.subscribe('RUNTIME_ERROR', (data) => {
      if (data.type === 'RUNTIME_ERROR') {
        cb({ loadId: data.loadId, nodeIndex: data.nodeIndex, transformId: data.transformId, error: data.error });
      }
    });
  }

  onCpuLoad(cb: (value: number) => void): UnsubscribeFn {
    return this.subscribe('CPU_LOAD', (data) => {
      if (data.type === 'CPU_LOAD') cb(data.value);
    });
  }

  dispose(): void {
    this.port.onmessage = null
    this.handlers.clear()
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private subscribe(
    type: string,
    cb: (data: WorkletOutboundMessage) => void,
  ): UnsubscribeFn {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(cb);
    return () => this.handlers.get(type)?.delete(cb);
  }
}
