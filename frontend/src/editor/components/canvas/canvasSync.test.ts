import { describe, expect, it } from "vitest";
import type { Edge, Node } from "reactflow";
import { contentKey, shouldLoadSavedGraph } from "./canvasSync";

const node = (id: number, params: Record<string, number>): Node => ({
  id: String(id),
  position: { x: 1, y: 2 },
  data: { nodeType: "default", transformId: 7, params },
});
const edge = (id: number): Edge => ({ id: String(id), source: "1", target: "2" });
const key = (nodes: Node[], edges: Edge[] = []) => contentKey(nodes, edges, new Map());

describe("contentKey", () => {
  it("ignores order, selection, drag state and handle nullness", () => {
    const a = key([node(1, { a: 1, b: 2 }), node(2, {})], [edge(3)]);
    const b = key(
      [{ ...node(2, {}), selected: true, dragging: true }, node(1, { b: 2, a: 1 })],
      [{ ...edge(3), sourceHandle: null, selected: true }],
    );

    expect(b).toBe(a);
  });

  it("differs when a param, position or edge changes", () => {
    const saved = key([node(1, { a: 1 })]);

    expect(key([node(1, { a: 2 })])).not.toBe(saved);
    expect(key([{ ...node(1, { a: 1 }), position: { x: 1.5, y: 2 } }])).not.toBe(saved);
    expect(key([node(1, { a: 1 })], [edge(3)])).not.toBe(saved);
  });
});

describe("shouldLoadSavedGraph", () => {
  const arrival = { replaced: false, canvas: "a", baseline: "a", incoming: "b", sent: new Set<string>() };

  it("loads a replacement, and a change elsewhere into an unedited canvas", () => {
    expect(shouldLoadSavedGraph({ ...arrival, replaced: true, canvas: "edited" })).toBe(true);
    expect(shouldLoadSavedGraph(arrival)).toBe(true);
  });

  it("never loads over unsaved edits or for the echo of a save", () => {
    expect(shouldLoadSavedGraph({ ...arrival, canvas: "edited" })).toBe(false);
    expect(shouldLoadSavedGraph({ ...arrival, sent: new Set(["b"]) })).toBe(false);
    expect(shouldLoadSavedGraph({ ...arrival, incoming: "a" })).toBe(false);
  });
});
