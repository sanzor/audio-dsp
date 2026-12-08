// Tracks whether the .wasm binary for this node has been fetched.
// 'idle'     — not fetched yet, will be fetched on next play
// 'fetching' — request in flight
// 'ready'    — binary present, safe to send to worklet
// 'error'    — fetch failed
export type BinaryStatus = 'idle' | 'fetching' | 'ready' | 'error';

export interface ActiveNode {
  id: number;                          // negative = unsaved temp ID, positive = persisted DB id
  transformId: number;
  position: { x: number; y: number };
  params: Record<string, number>;      // param name → current value, sent to worklet at runtime
  binary: Uint8Array | null;           // fetched .wasm bytes, null until first play
  binaryStatus: BinaryStatus;
  binaryError: string | null;
}

export interface ActiveEdge {
  id: number;                          // negative = unsaved temp ID, positive = persisted DB id
  fromNodeId: number;
  toNodeId: number;
  fromPortId: number;
  toPortId: number;
}

// An edge from the graph's Source node: raw pipeline audio routed into one
// input port of a transform node (any port, program or sidechain).
export interface ActiveRawInputEdge {
  id: number;
  toNodeId: number;
  toPortId: number;
}

export interface ActiveGraph {
  id: number | null;                   // null = not yet saved to backend
  regionId: number | null;
  name: string;
  nodes: Map<number, ActiveNode>;
  edges: Map<number, ActiveEdge>;
  // Present for editor-built graphs, where the Source node's edges say which
  // port receives raw input. Absent = legacy behavior (raw audio feeds port 0
  // of every node with no incoming edge).
  rawInputEdges?: ActiveRawInputEdge[];
  isDirty: boolean;
  enabled: boolean;                    // whether audio routes through the graph on play
}
