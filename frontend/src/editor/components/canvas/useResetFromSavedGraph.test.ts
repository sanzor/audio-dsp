import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Edge, Node } from "reactflow";
import type { Graph } from "@/editor/domain/Graph/Graph";
import { useResetFromSavedGraph } from "./useResetFromSavedGraph";

/* eslint-disable react-hooks/rules-of-hooks -- the hook runs against the stand-in below, not in React */
// No DOM in this test setup, so the React hooks are replaced by their rules:
// state and refs live in slots, an effect runs when a dependency changed, and
// the hook is "re-rendered" by calling it again.
const react = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", () => {
  const slot = <T>(initial: () => T): [T, number] => {
    const i = react.cursor++;
    if (!(i in react.slots)) react.slots[i] = initial();
    return [react.slots[i] as T, i];
  };
  return {
    useState: (initial: unknown) => {
      const [value, i] = slot(() => initial);
      return [value, (next: unknown) => { react.slots[i] = next; }];
    },
    useRef: (initial: unknown) => slot(() => ({ current: initial }))[0],
    useMemo: (factory: () => unknown) => factory(),
    useCallback: (callback: unknown) => callback,
    useEffect: (effect: () => void, deps: unknown[]) => {
      const [previous, i] = slot<unknown[] | null>(() => null);
      react.slots[i] = deps;
      if (previous == null || deps.some((dep, d) => !Object.is(dep, previous[d]))) effect();
    },
  };
});

const catalog = vi.hoisted(() => ({
  summaries: new Map<number, { name: string }>(),
  definitions: new Map<number, unknown>(),
}));
vi.mock("@/shared/catalog/TransformStore", () => ({
  useTransformStore: Object.assign(
    (selector?: (state: typeof catalog) => unknown) => (selector ? selector(catalog) : catalog),
    { getState: () => catalog },
  ),
}));

function savedGraph({ x = 0, savedAt = 0, id = 1, gain = 1 } = {}): Graph {
  return {
    id,
    updatedAt: new Date(savedAt),
    nodes: [{ id: 5, nodeType: "default", transformId: 7, position: { x, y: 0 }, params: { gain } }],
    edges: [],
  } as unknown as Graph;
}

describe("useResetFromSavedGraph", () => {
  let nodes: Node[] = [];
  let edges: Edge[] = [];
  const setNodes = vi.fn((next: Node[]) => { nodes = next; });
  const setEdges = vi.fn((next: Edge[]) => { edges = next; });
  const nextTempIdRef = { current: -1 };

  const render = (graph: Graph | undefined, { regionId = 1, revision = 0 } = {}) => {
    react.cursor = 0;
    return useResetFromSavedGraph({
      regionId, graphId: graph?.id, graph, revision, nodes, edges, setNodes, setEdges, nextTempIdRef,
    });
  };
  // Renders until the effect's updates are visible, as React would.
  const settle = (graph: Graph | undefined, options?: { regionId?: number; revision?: number }) => {
    render(graph, options);
    return render(graph, options);
  };

  const move = (x: number) => { nodes = nodes.map((n) => ({ ...n, position: { x, y: 0 } })); };
  const select = () => { nodes = nodes.map((n) => ({ ...n, selected: true, dragging: false })); };

  beforeEach(() => {
    react.slots = [];
    nodes = [];
    edges = [];
    catalog.summaries = new Map([[7, { name: "Gain" }]]);
    setNodes.mockClear();
    setEdges.mockClear();
  });

  it("loads the saved graph on first load and reports it as saved", () => {
    const result = settle(savedGraph({ x: 3 }));

    expect(nodes[0]).toMatchObject({ position: { x: 3 }, data: { label: "Gain" } });
    expect(result).toMatchObject({ canvasGraphId: 1, hasUnsavedEdits: false });
  });

  it("keeps unsaved nodes when transform summaries change or a refetch returns an identical graph", () => {
    settle(savedGraph());
    move(40);
    catalog.summaries = new Map([...catalog.summaries, [8, { name: "Delay" }]]);
    settle(savedGraph());

    expect(setNodes).toHaveBeenCalledTimes(1);
  });

  it("does not count selection as an edit", () => {
    settle(savedGraph());
    select();

    expect(settle(savedGraph()).hasUnsavedEdits).toBe(false);
  });

  it("keeps the canvas and selection when a save completes and is refetched", () => {
    settle(savedGraph());
    move(10);
    select();
    settle(savedGraph()).noteSaveSent(1, nodes, edges);
    const result = settle(savedGraph({ x: 10, savedAt: 1 }));
    settle(savedGraph({ x: 10, savedAt: 1 }));

    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(nodes[0].selected).toBe(true);
    expect(result.hasUnsavedEdits).toBe(false);
  });

  it("keeps edits made while a save was in flight, still unsaved", () => {
    settle(savedGraph());
    move(10);
    settle(savedGraph()).noteSaveSent(1, nodes, edges);
    move(20);
    const result = settle(savedGraph({ x: 10, savedAt: 1 }));
    settle(savedGraph({ x: 10, savedAt: 1 }));

    expect(nodes[0].position.x).toBe(20);
    expect(result.hasUnsavedEdits).toBe(true);
  });

  it("keeps an edit that returns to the previously saved content during a save", () => {
    settle(savedGraph());
    move(10);
    settle(savedGraph()).noteSaveSent(1, nodes, edges);
    move(0);
    const result = settle(savedGraph({ x: 10, savedAt: 1 }));

    expect(nodes[0].position.x).toBe(0);
    expect(result.hasUnsavedEdits).toBe(true);
  });

  it("tolerates float drift in what the server echoes back", () => {
    settle(savedGraph());
    move(123.45678901234567);
    settle(savedGraph()).noteSaveSent(1, nodes, edges);

    expect(settle(savedGraph({ x: 123.45678901234568, savedAt: 1 })).hasUnsavedEdits).toBe(false);
    expect(setNodes).toHaveBeenCalledTimes(1);
  });

  it("loads a graph changed elsewhere into a canvas without unsaved edits", () => {
    settle(savedGraph());
    const result = settle(savedGraph({ x: 50, savedAt: 1 }));

    expect(nodes[0].position.x).toBe(50);
    expect(result.hasUnsavedEdits).toBe(false);
  });

  it("keeps unsaved edits when the graph changed elsewhere", () => {
    settle(savedGraph());
    move(10);
    const result = settle(savedGraph({ x: 50, savedAt: 1 }));

    expect(nodes[0].position.x).toBe(10);
    expect(result.hasUnsavedEdits).toBe(true);
  });

  it("discards unsaved edits when the graph is deliberately replaced", () => {
    settle(savedGraph());
    move(10);
    const result = settle(savedGraph({ savedAt: 1 }), { revision: 1 });

    expect(nodes[0].position.x).toBe(0);
    expect(result.hasUnsavedEdits).toBe(false);
  });

  it("loads on a graph or region switch, ignoring the previous graph's save", () => {
    settle(savedGraph());
    move(10);
    settle(savedGraph()).noteSaveSent(1, nodes, edges);

    const other = savedGraph({ id: 2, x: 30 });
    expect(render(other, { regionId: 2 }).canvasGraphId).toBe(1);
    expect(render(other, { regionId: 2 })).toMatchObject({ canvasGraphId: 2, hasUnsavedEdits: false });
    expect(nodes[0].position.x).toBe(30);
  });

  it("shows a save that lands after the user came back to the graph", () => {
    settle(savedGraph());
    move(10);
    settle(savedGraph()).noteSaveSent(1, nodes, edges);
    settle(savedGraph({ id: 2 }), { regionId: 2 });
    settle(savedGraph());
    const result = settle(savedGraph({ x: 10, savedAt: 1 }));

    expect(nodes[0].position.x).toBe(10);
    expect(result.hasUnsavedEdits).toBe(false);
  });

  it("leaves another graph's canvas alone when a slow save finishes", () => {
    settle(savedGraph());
    move(10);
    settle(savedGraph()).noteSaveSent(1, nodes, edges);
    const other = savedGraph({ id: 2, x: 30 });
    settle(other, { regionId: 2 });
    move(31);
    // Graph 1's save lands in the store; the canvas is still given graph 2.
    const result = settle(other, { regionId: 2 });

    expect(nodes[0].position.x).toBe(31);
    expect(result).toMatchObject({ canvasGraphId: 2, hasUnsavedEdits: true });
  });
});
