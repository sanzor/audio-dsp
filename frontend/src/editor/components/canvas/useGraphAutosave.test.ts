import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Node } from "reactflow";
import { useGraphAutosave } from "./useGraphAutosave";
import { graphSaver } from "@/editor/api/graphs/graphAutosave";
import { useProjectStore } from "@/shared/auth/stores/projectStore";

/* eslint-disable react-hooks/rules-of-hooks -- run against the stand-in below, not in React */
// Refs and effects by their rules, including an effect's cleanup.
const react = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", () => ({
  useRef: (initial: unknown) => {
    const i = react.cursor++;
    react.slots[i] ??= { current: initial };
    return react.slots[i];
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const i = react.cursor++;
    const previous = react.slots[i] as { deps: unknown[]; cleanup: void | (() => void) } | undefined;
    if (previous && deps.every((dep, d) => Object.is(dep, previous.deps[d]))) return;
    previous?.cleanup?.();
    react.slots[i] = { deps, cleanup: effect() };
  },
  useSyncExternalStore: () => null,
}));

const node = (x: number, dragging = false): Node => ({
  id: "1", position: { x, y: 0 }, dragging, data: { nodeType: "source" },
});

describe("useGraphAutosave", () => {
  const change = vi.spyOn(graphSaver, "change");
  const flush = vi.spyOn(graphSaver, "flush");

  const render = (canvasGraphId: number | null, x: number, { dragging = false, savedKey = "0" } = {}) => {
    react.cursor = 0;
    useGraphAutosave({ canvasGraphId, nodes: [node(x, dragging)], edges: [], canvasKey: String(x), savedKey });
  };
  const unmount = () =>
    react.slots.forEach((slot) => (slot as { cleanup?: () => void }).cleanup?.());

  beforeEach(() => {
    react.slots = [];
    change.mockReset();
    flush.mockReset();
    useProjectStore.setState({ activeProject: { project_id: 10, name: "p", role: "owner" } });
  });
  afterEach(() => graphSaver.reset());

  it("reports content changes and drags, not selection or the saved graph catching up", () => {
    render(1, 0);
    render(1, 0);
    render(1, 5, { dragging: true });
    render(1, 5);
    render(1, 5, { savedKey: "5" });

    expect(change.mock.calls.map(([id, content, context]) => [id, content.key, context.dragging])).toEqual([
      [1, "0", false], [1, "5", true], [1, "5", false],
    ]);
    expect(JSON.parse(change.mock.calls[2][1].state).nodes[0].position.x).toBe(5);
    expect(flush).not.toHaveBeenCalled();
  });

  it("flushes the graph the canvas leaves, and on unmount", () => {
    render(1, 0);
    render(2, 7);
    expect(flush.mock.calls).toEqual([[1]]);

    unmount();
    expect(flush.mock.calls).toEqual([[1], [2]]);
  });

  it("reports nothing for a canvas without a graph", () => {
    render(null, 0);

    expect(change).not.toHaveBeenCalled();
  });
});
