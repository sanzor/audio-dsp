import { create } from "zustand";
import type {
  CompositeEdge,
  CompositeGraphDefinition,
  CompositeNode,
} from "@/shared/domain/Transform/CompositeGraphDefinition";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { emptyHistory, record, redo, undo, type History } from "@/creator/domain/history";

// The in-progress composite-transform wiring graph being authored on the
// Creator's composite canvas. Kept as its own store rather than folded into
// CreatorStore.ts — this shape (nodes/edges maps) doesn't fit anything
// already there, unlike editingTransformSource's single string.
//
// Node position is persisted server-side (CompositeNode.position, see
// CompositeGraphDefinition.ts) — toGraphDefinition() below includes it in
// the save payload, and composite-canvas.tsx seeds each node's initial
// position from the loaded definition, falling back to auto-layout only for
// nodes that never had a saved position.

export interface CanvasLeafNode {
  node_id: number;
  node_kind: "leaf";
  transform_id: number;
  position: { x: number; y: number };
}

export interface CanvasIoNode {
  node_id: number;
  node_kind: "input" | "output";
  name: string;
  position: { x: number; y: number };
}

// A composite's externally-visible ports are derived from Input/Output
// nodes wired into the graph (see CompositeGraphDefinition.ts) — so
// CanvasNode is a union just like the wire-format CompositeNode, both
// leaf and IO nodes living in the same `nodes` map.
export type CanvasNode = CanvasLeafNode | CanvasIoNode;

const edgeKey = (e: Pick<CompositeEdge, "from_node_id" | "from_port" | "to_node_id" | "to_port">) =>
  `${e.from_node_id}:${e.from_port}->${e.to_node_id}:${e.to_port}`;

// Default names for freshly-dropped IO nodes are generated as
// `${direction}_${n}`, unique across every Input/Output node's name in the
// graph (both directions share one namespace — see CompositeIoNode.name's
// doc comment in CompositeGraphDefinition.ts).
function nextIoName(graph: EditingCompositeGraph, direction: "input" | "output"): string {
  const existingNames = new Set(
    [...graph.nodes.values()].filter((n): n is CanvasIoNode => n.node_kind !== "leaf").map((n) => n.name)
  );
  let i = 1;
  let candidate = `${direction}_${i}`;
  while (existingNames.has(candidate)) {
    i += 1;
    candidate = `${direction}_${i}`;
  }
  return candidate;
}

export interface EditingCompositeGraph {
  transformId: number;
  nodes: Map<number, CanvasNode>;
  edges: Map<string, CompositeEdge>;
  // Session-only "temporarily excluded from the compiled graph" flag — no
  // backend concept, no field on CompositeNode/CompositeGraphDefinition (see
  // agents/decisions/0005-composite-node-inspector.md). Reset whenever a
  // composite is (re)opened via beginEditingCompositeGraph. A disabled node
  // and its incident edges are stripped out of toGraphDefinition()'s output
  // (so Save persists the graph as if the node were removed) and out of the
  // Preview/Play compile input (composite-canvas.tsx) — never out of `nodes`/
  // `edges` themselves, so the node stays visible (grayed out) on the canvas.
  disabledNodes: Set<number>;
  nextNodeId: number;
  revision: number;
  savedRevision: number;
}

// What undo restores. Every edit replaces these collections instead of mutating
// them, so snapshots share them. nextNodeId is deliberately left out: it never
// goes back, so an id is never reused for another node.
type GraphSnapshot = Pick<EditingCompositeGraph, "nodes" | "edges" | "disabledNodes">;

// React Flow's own selection, fed back to it. Not part of the graph.
export interface FlowSelection {
  nodes: ReadonlySet<number>;
  edges: ReadonlySet<string>;
}

const emptySelection = (): FlowSelection => ({ nodes: new Set(), edges: new Set() });

const snapshotOf = ({ nodes, edges, disabledNodes }: EditingCompositeGraph): GraphSnapshot => ({
  nodes,
  edges,
  disabledNodes,
});

function sameNode(a: CanvasNode, b: CanvasNode | undefined): boolean {
  if (!b || a.node_kind !== b.node_kind) return false;
  if (a.position.x !== b.position.x || a.position.y !== b.position.y) return false;
  if (a.node_kind === "leaf") return b.node_kind === "leaf" && a.transform_id === b.transform_id;
  return b.node_kind !== "leaf" && a.name === b.name;
}

// An edge's key holds all of its fields, so comparing keys is enough.
function sameGraph(a: GraphSnapshot, b: GraphSnapshot): boolean {
  return (
    a.nodes.size === b.nodes.size &&
    a.edges.size === b.edges.size &&
    a.disabledNodes.size === b.disabledNodes.size &&
    [...a.nodes].every(([id, node]) => sameNode(node, b.nodes.get(id))) &&
    [...a.edges.keys()].every((key) => b.edges.has(key)) &&
    [...a.disabledNodes].every((id) => b.disabledNodes.has(id))
  );
}

// Drops selection of anything the graph no longer has.
function prunedSelection(
  graph: GraphSnapshot,
  flowSelection: FlowSelection,
  selectedNodeId: number | null
): { flowSelection: FlowSelection; selectedNodeId: number | null } {
  return {
    flowSelection: {
      nodes: new Set([...flowSelection.nodes].filter((id) => graph.nodes.has(id))),
      edges: new Set([...flowSelection.edges].filter((key) => graph.edges.has(key))),
    },
    selectedNodeId: selectedNodeId != null && graph.nodes.has(selectedNodeId) ? selectedNodeId : null,
  };
}

interface CompositeCanvasState {
  editingGraph: EditingCompositeGraph | null;
  // Per-node inspector selection driving the bottom panel in
  // composite-canvas.tsx — net-new, replaces the old openModal({type:
  // "transformDetails"}) call on node click. Lives outside EditingCompositeGraph
  // since it's a pure view concern, not part of the graph being edited.
  selectedNodeId: number | null;
  flowSelection: FlowSelection;
  // Undo/redo for the open graph, in memory only (decision 0022).
  history: History<GraphSnapshot>;
  // The graph as it was when the running node drag or held arrow key started.
  dragStart: GraphSnapshot | null;
  arrowKeyHeld: boolean;

  beginEditingCompositeGraph: (
    transformId: number,
    initial: CompositeGraphDefinition | undefined,
    positions: Map<number, { x: number; y: number }>
  ) => void;
  addNode: (transformId: number, position: { x: number; y: number }) => number;
  addIoNode: (direction: "input" | "output", position: { x: number; y: number }) => number;
  renameIoNode: (nodeId: number, name: string) => void;
  removeNode: (nodeId: number) => void;
  // Removes nodes (with their wires) and wires as one undo step.
  removeElements: (nodeIds: number[], edgeKeys: string[]) => void;
  // While `dragging` or an arrow key is held, moves are collected into one step.
  moveNodes: (moves: { nodeId: number; position: { x: number; y: number } }[], dragging: boolean) => void;
  endDrag: () => void;
  // Arrow key down (`repeat` while it stays down) and its release.
  holdArrowKey: (repeat: boolean) => void;
  releaseArrowKey: () => void;
  addEdge: (edge: CompositeEdge) => void;
  setFlowSelected: (
    nodes: { id: number; selected: boolean }[],
    edges: { id: string; selected: boolean }[]
  ) => void;
  undo: () => void;
  redo: () => void;
  selectNode: (nodeId: number | null) => void;
  toggleNodeDisabled: (nodeId: number) => void;
  // `revision` is editingGraph.revision as it was when the save was sent.
  markSaved: (revision: number) => void;
  isDirty: () => boolean;
  toGraphDefinition: () => CompositeGraphDefinition;
  reset: () => void;
}

// Revisions are unique across every opened graph, so a late save can't match a
// graph opened after it was sent (another composite, or the same one reopened).
let lastRevision = 0;
const nextRevision = () => ++lastRevision;

function bump(): Pick<EditingCompositeGraph, "revision"> {
  return { revision: nextRevision() };
}

export const useCompositeCanvasStore = create<CompositeCanvasState>()((set, get) => ({
  editingGraph: null,
  selectedNodeId: null,
  flowSelection: emptySelection(),
  history: emptyHistory(),
  dragStart: null,
  arrowKeyHeld: false,

  beginEditingCompositeGraph: (transformId, initial, positions) => {
    const nodes = new Map<number, CanvasNode>();
    let maxNodeId = 0;
    for (const n of initial?.nodes ?? []) {
      const position = positions.get(n.node_id) ?? { x: 0, y: 0 };
      // Wire tag is "primitive" | "composite" (the referenced transform's
      // own kind, see CompositeGraphDefinition.ts) — the canvas's internal
      // model collapses both into one "leaf" tag, since nothing on the
      // canvas side cares which it is. Narrowing via `"transform_id" in n`
      // rather than an node_kind equality check against two literals — the
      // latter doesn't narrow the else branch to CompositeIoNode reliably
      // since CompositeLeafNode.node_kind is itself a two-value union.
      if ("transform_id" in n) {
        nodes.set(n.node_id, { node_id: n.node_id, node_kind: "leaf", transform_id: n.transform_id, position });
      } else {
        nodes.set(n.node_id, { node_id: n.node_id, node_kind: n.node_kind, name: n.name, position });
      }
      maxNodeId = Math.max(maxNodeId, n.node_id);
    }
    const edges = new Map<string, CompositeEdge>();
    for (const e of initial?.edges ?? []) {
      edges.set(edgeKey(e), e);
    }
    const revision = nextRevision();
    set({
      editingGraph: {
        transformId,
        nodes,
        edges,
        disabledNodes: new Set(),
        nextNodeId: maxNodeId + 1,
        revision,
        savedRevision: revision,
      },
      selectedNodeId: null,
      flowSelection: emptySelection(),
      history: emptyHistory(),
      dragStart: null,
      arrowKeyHeld: false,
    });
  },

  addNode: (transformId, position) => {
    const graph = get().editingGraph;
    if (!graph) return -1;
    const nodeId = graph.nextNodeId;
    const nodes = new Map(graph.nodes);
    nodes.set(nodeId, { node_id: nodeId, node_kind: "leaf", transform_id: transformId, position });
    change({ nodes, nextNodeId: nodeId + 1 });
    return nodeId;
  },

  addIoNode: (direction, position) => {
    const graph = get().editingGraph;
    if (!graph) return -1;
    const nodeId = graph.nextNodeId;
    const name = nextIoName(graph, direction);
    const nodes = new Map(graph.nodes);
    nodes.set(nodeId, { node_id: nodeId, node_kind: direction, name, position });
    change({ nodes, nextNodeId: nodeId + 1 });
    return nodeId;
  },

  renameIoNode: (nodeId, name) => {
    const graph = get().editingGraph;
    if (!graph) return;
    const node = graph.nodes.get(nodeId);
    if (!node || node.node_kind === "leaf") return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const existingNames = new Set(
      [...graph.nodes.values()]
        .filter((n): n is CanvasIoNode => n.node_kind !== "leaf" && n.node_id !== nodeId)
        .map((n) => n.name)
    );
    if (existingNames.has(trimmed)) return;
    const nodes = new Map(graph.nodes);
    nodes.set(nodeId, { ...node, name: trimmed });
    change({ nodes });
  },

  removeNode: (nodeId) => get().removeElements([nodeId], []),

  removeElements: (nodeIds, edgeKeys) => {
    const graph = get().editingGraph;
    if (!graph) return;
    const removed = new Set(nodeIds);
    const removedEdges = new Set(edgeKeys);
    change({
      nodes: new Map([...graph.nodes].filter(([id]) => !removed.has(id))),
      edges: new Map(
        [...graph.edges].filter(
          ([key, e]) => !removedEdges.has(key) && !removed.has(e.from_node_id) && !removed.has(e.to_node_id)
        )
      ),
      disabledNodes: new Set([...graph.disabledNodes].filter((id) => !removed.has(id))),
    });
  },

  moveNodes: (moves, dragging) => {
    const graph = get().editingGraph;
    if (!graph) return;
    const nodes = new Map(graph.nodes);
    for (const { nodeId, position } of moves) {
      const node = nodes.get(nodeId);
      if (node && (node.position.x !== position.x || node.position.y !== position.y)) {
        nodes.set(nodeId, { ...node, position });
      }
    }
    if (!dragging && !get().arrowKeyHeld) {
      change({ nodes });
      return;
    }
    const next = { ...graph, nodes };
    if (sameGraph(graph, next)) return;
    // Position is cosmetic, but it is saved, so a move marks the graph unsaved.
    // History waits for endDrag: the whole drag is one step.
    set({ editingGraph: { ...next, ...bump() }, dragStart: get().dragStart ?? snapshotOf(graph) });
  },

  endDrag: () => {
    // React Flow reports each arrow-key move as a finished drag.
    if (!get().arrowKeyHeld) closeGesture();
  },

  holdArrowKey: (repeat) => {
    // A new press never joins an earlier one whose release was missed.
    if (!repeat) closeGesture();
    set({ arrowKeyHeld: true });
  },

  releaseArrowKey: () => {
    if (get().arrowKeyHeld) closeGesture();
  },

  addEdge: (edge) => {
    const graph = get().editingGraph;
    if (!graph) return;
    const edges = new Map(graph.edges);
    edges.set(edgeKey(edge), edge);
    change({ edges });
  },

  setFlowSelected: (nodes, edges) => {
    const { flowSelection } = get();
    const nextNodes = new Set(flowSelection.nodes);
    const nextEdges = new Set(flowSelection.edges);
    for (const { id, selected } of nodes) {
      if (selected) nextNodes.add(id);
      else nextNodes.delete(id);
    }
    for (const { id, selected } of edges) {
      if (selected) nextEdges.add(id);
      else nextEdges.delete(id);
    }
    set({ flowSelection: { nodes: nextNodes, edges: nextEdges } });
  },

  undo: () => travel(undo),
  redo: () => travel(redo),

  selectNode: (nodeId) => set({ selectedNodeId: nodeId }),

  // Toggling bumps revision (marks the graph dirty) even though the
  // flag itself is never persisted — Save's payload genuinely changes shape
  // (the node and its incident edges drop out, see toGraphDefinition below),
  // so the dirty indicator must reflect that real consequence.
  toggleNodeDisabled: (nodeId) => {
    const graph = get().editingGraph;
    if (!graph?.nodes.has(nodeId)) return;
    const disabledNodes = new Set(graph.disabledNodes);
    if (disabledNodes.has(nodeId)) disabledNodes.delete(nodeId);
    else disabledNodes.add(nodeId);
    change({ disabledNodes });
  },

  markSaved: (revision) => {
    const graph = get().editingGraph;
    // Older than the baseline: sent for an earlier opening, or overtaken by a newer save.
    if (!graph || revision <= graph.savedRevision) return;
    set({ editingGraph: { ...graph, savedRevision: revision } });
  },

  isDirty: () => {
    const graph = get().editingGraph;
    return graph != null && graph.revision !== graph.savedRevision;
  },

  // Disabled nodes are filtered out here (and their incident edges with
  // them) — Save persists the graph as though they'd been removed. There's
  // no persisted "disabled" state to round-trip; re-opening this composite
  // later starts every node enabled again.
  toGraphDefinition: () => {
    const graph = get().editingGraph;
    if (!graph) return { nodes: [], edges: [] };
    const enabledNodes = [...graph.nodes.values()].filter((n) => !graph.disabledNodes.has(n.node_id));
    const enabledIds = new Set(enabledNodes.map((n) => n.node_id));
    const nodes: CompositeNode[] = enabledNodes.map((n) =>
      n.node_kind === "leaf"
        ? {
            node_id: n.node_id,
            // The wire tag must be the referenced transform's own kind
            // (see CompositeGraphDefinition.ts) — falls back to
            // "primitive" if its definition hasn't been resolved into
            // useTransformStore yet (shouldn't happen in practice: the
            // canvas resolves every referenced leaf's definition to render
            // its ports in the first place), rather than failing save
            // outright; a wrong guess surfaces as a clear validate/publish
            // error server-side instead of a silent save failure.
            node_kind: useTransformStore.getState().definitions.get(n.transform_id)?.kind ?? "primitive",
            transform_id: n.transform_id,
            position: n.position,
          }
        : { node_id: n.node_id, node_kind: n.node_kind, name: n.name, position: n.position }
    );
    return {
      nodes,
      edges: [...graph.edges.values()].filter((e) => enabledIds.has(e.from_node_id) && enabledIds.has(e.to_node_id)),
    };
  },

  reset: () =>
    set({
      editingGraph: null,
      selectedNodeId: null,
      flowSelection: emptySelection(),
      history: emptyHistory(),
      dragStart: null,
      arrowKeyHeld: false,
    }),
}));

// Records the running drag or held-key move, if there is one, as one step.
function closeGesture() {
  const { editingGraph: graph, dragStart, history } = useCompositeCanvasStore.getState();
  useCompositeCanvasStore.setState({
    arrowKeyHeld: false,
    dragStart: null,
    history: !graph || !dragStart || sameGraph(dragStart, graph) ? history : record(history, dragStart),
  });
}

// One user action: a new revision and one undo step, or nothing at all if
// the graph would not change.
function change(patch: Partial<GraphSnapshot> & { nextNodeId?: number }) {
  const store = useCompositeCanvasStore;
  closeGesture();
  const { editingGraph: graph, history, flowSelection, selectedNodeId } = store.getState();
  if (!graph) return;
  const next = { ...graph, ...patch };
  if (sameGraph(graph, next)) return;
  store.setState({
    editingGraph: { ...next, ...bump() },
    history: record(history, snapshotOf(graph)),
    ...prunedSelection(next, flowSelection, selectedNodeId),
  });
}

function travel(direction: typeof undo<GraphSnapshot>) {
  const store = useCompositeCanvasStore;
  closeGesture();
  const { editingGraph: graph, history, flowSelection, selectedNodeId } = store.getState();
  if (!graph) return;
  const result = direction(history, snapshotOf(graph));
  if (!result) return;
  store.setState({
    editingGraph: { ...graph, ...result.present, ...bump() },
    history: result.history,
    ...prunedSelection(result.present, flowSelection, selectedNodeId),
  });
}
