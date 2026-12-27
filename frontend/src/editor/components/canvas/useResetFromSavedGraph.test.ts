import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Graph } from "@/editor/domain/Graph/Graph";
import { useResetFromSavedGraph } from "./useResetFromSavedGraph";

// No DOM in this test setup, so `useEffect` is replaced by its dependency rule
// (run on first render, then only when a dependency changes) and the hook is
// "re-rendered" by calling it again.
const react = vi.hoisted(() => ({ deps: null as unknown[] | null, state: null as unknown }));
vi.mock("react", () => ({
  useState: (initial: unknown) => [react.state ?? initial, (value: unknown) => { react.state = value; }],
  useEffect: (effect: () => void, deps: unknown[]) => {
    const changed = react.deps == null || deps.some((dep, i) => !Object.is(dep, react.deps![i]));
    react.deps = deps;
    if (changed) effect();
  },
}));

const catalog = vi.hoisted(() => ({ summaries: new Map<number, { name: string }>() }));
vi.mock("@/shared/catalog/TransformStore", () => ({
  useTransformStore: Object.assign(
    (selector?: (state: typeof catalog) => unknown) => (selector ? selector(catalog) : catalog),
    { getState: () => catalog },
  ),
}));

function savedGraph(x = 0, savedAt = 0): Graph {
  return {
    id: 1,
    updatedAt: new Date(savedAt),
    nodes: [{ id: 5, nodeType: "default", transformId: 7, position: { x, y: 0 }, params: {} }],
    edges: [],
  } as unknown as Graph;
}

describe("useResetFromSavedGraph", () => {
  const setNodes = vi.fn();
  const setEdges = vi.fn();
  const nextTempIdRef = { current: -1 };
  const useRender = (graph: Graph, graphId = 1, regionId = 1) =>
    useResetFromSavedGraph({ regionId, graphId, graph, setNodes, setEdges, nextTempIdRef });

  beforeEach(() => {
    react.deps = null;
    react.state = null;
    catalog.summaries = new Map([[7, { name: "Gain" }]]);
    setNodes.mockClear();
    setEdges.mockClear();
  });

  it("keeps unsaved nodes when transform summaries change", () => {
    const graph = savedGraph();
    useRender(graph);
    catalog.summaries = new Map([...catalog.summaries, [8, { name: "Delay" }]]);
    useRender(graph);

    expect(setNodes).toHaveBeenCalledTimes(1);
    expect(setEdges).toHaveBeenCalledTimes(1);
  });

  it("keeps unsaved nodes when a refetch returns an identical graph object", () => {
    useRender(savedGraph());
    useRender(savedGraph());

    expect(setNodes).toHaveBeenCalledTimes(1);
  });

  it("resets after a save even when the saved content is unchanged", () => {
    useRender(savedGraph(0, 1));
    useRender(savedGraph(0, 2));

    expect(setNodes).toHaveBeenCalledTimes(2);
  });

  it("reports which graph the canvas holds only after loading it", () => {
    const graph = savedGraph();
    expect(useRender(graph)).toBeNull();
    expect(useRender(graph)).toBe(1);
    // The switching render still holds graph 1.
    expect(useRender(savedGraph(10), 2)).toBe(1);
    expect(useRender(savedGraph(10), 2)).toBe(2);
  });

  it("resets when the saved graph, the graph id or the region changes", () => {
    useRender(savedGraph());
    useRender(savedGraph(10));
    useRender(savedGraph(10), 2);
    useRender(savedGraph(10), 2, 3);

    expect(setNodes).toHaveBeenCalledTimes(4);
    expect(setNodes.mock.calls[1][0][0]).toMatchObject({ position: { x: 10 }, data: { label: "Gain" } });
  });
});
