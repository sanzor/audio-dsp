// Undo / redo of the region graph canvas by snapshots (decision 0022 point 8).
import type { Edge, Node } from "reactflow";

export const HISTORY_LIMIT = 100;

export interface GraphSnapshot {
  nodes: Node[];
  edges: Edge[];
}

// One step per user action. An action is announced before it changes the canvas
// (`begin`, or `startGesture` for a drag) and recorded by `settle` once the
// canvas has changed, only if `keyOf` differs. Changes nobody announced
// (selection, measured sizes, labels, automatic updates) are never steps.
export class GraphHistory {
  private past: GraphSnapshot[] = [];
  private future: GraphSnapshot[] = [];
  private pending: GraphSnapshot | null = null;
  private gesture = false;
  private readonly keyOf: (snapshot: GraphSnapshot) => string;

  constructor(keyOf: (snapshot: GraphSnapshot) => string) {
    this.keyOf = keyOf;
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  begin(current: GraphSnapshot): void {
    if (this.gesture) return;
    this.settle(current);
    this.pending = current;
  }

  // Everything until endGesture is one step.
  startGesture(current: GraphSnapshot): void {
    this.gesture = false;
    this.begin(current);
    this.gesture = true;
  }

  endGesture(): void {
    this.gesture = false;
  }

  settle(current: GraphSnapshot): void {
    if (this.gesture || !this.pending) return;
    const before = this.pending;
    this.pending = null;
    if (this.keyOf(before) === this.keyOf(current)) return;
    this.past = [...this.past, before].slice(-HISTORY_LIMIT);
    this.future = [];
  }

  // A replacement of the whole canvas as one step, even in the middle of a drag.
  replace(current: GraphSnapshot, next: GraphSnapshot): void {
    this.gesture = false;
    this.begin(current);
    this.settle(next);
  }

  // The snapshot to show instead of `current`, or null if there is none.
  undo(current: GraphSnapshot): GraphSnapshot | null {
    if (this.gesture) return null;
    this.settle(current);
    const previous = this.past.pop();
    if (!previous) return null;
    this.future.push(current);
    return previous;
  }

  redo(current: GraphSnapshot): GraphSnapshot | null {
    if (this.gesture) return null;
    this.settle(current);
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }

  // Rewrites every held snapshot, for automatic updates that must survive undo.
  map(update: (snapshot: GraphSnapshot) => GraphSnapshot): void {
    this.past = this.past.map(update);
    this.future = this.future.map(update);
    if (this.pending) this.pending = update(this.pending);
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.pending = null;
    this.gesture = false;
  }
}

// The canvas showing `target`: its content, with selection and measured sizes
// kept from what is on screen now.
export function restoreSnapshot(current: GraphSnapshot, target: GraphSnapshot): GraphSnapshot {
  const nodes = new Map(current.nodes.map((node) => [node.id, node]));
  const edges = new Map(current.edges.map((edge) => [edge.id, edge]));
  return {
    nodes: target.nodes.map((node) => {
      const live = nodes.get(node.id);
      if (live) {
        return { ...live, position: node.position, data: { ...node.data, label: live.data.label } };
      }
      // Brought back: the canvas must measure it again.
      const restored = { ...node, selected: false, dragging: false };
      delete restored.width;
      delete restored.height;
      delete restored.positionAbsolute;
      return restored;
    }),
    edges: target.edges.map((edge) => ({ ...edge, selected: edges.get(edge.id)?.selected ?? false })),
  };
}

type ShortcutEvent = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

export function historyShortcut({ key, ctrlKey, metaKey, shiftKey, altKey }: ShortcutEvent): "undo" | "redo" | null {
  if (altKey || !(ctrlKey || metaKey)) return null;
  const pressed = key.toLowerCase();
  if (pressed === "z") return shiftKey ? "redo" : "undo";
  if (pressed === "y" && ctrlKey && !shiftKey) return "redo";
  return null;
}
