import { describe, expect, it } from "vitest";
import type { Node } from "reactflow";
import { contentKey } from "./canvasSync";
import { GraphHistory, HISTORY_LIMIT, historyShortcut, restoreSnapshot, type GraphSnapshot } from "./graphHistory";

const node = (id: number, x = 0): Node => ({
  id: String(id),
  position: { x, y: 0 },
  data: { nodeId: id, nodeType: "default", transformId: 7, label: "Gain", params: {} },
});
const at = (x: number): GraphSnapshot => ({ nodes: [node(5, x)], edges: [] });
const x = (snapshot: GraphSnapshot | null) => snapshot?.nodes[0].position.x;
const newHistory = () => new GraphHistory((s) => contentKey(s.nodes, s.edges, new Map()));

// A user action from one canvas to another.
const act = (history: GraphHistory, from: GraphSnapshot, to: GraphSnapshot) => {
  history.begin(from);
  history.settle(to);
};

describe("GraphHistory", () => {
  it("undoes and redoes steps in order", () => {
    const history = newHistory();
    act(history, at(0), at(1));
    act(history, at(1), at(2));

    expect(x(history.undo(at(2)))).toBe(1);
    expect(x(history.undo(at(1)))).toBe(0);
    expect(history.undo(at(0))).toBeNull();
    expect(x(history.redo(at(0)))).toBe(1);
    expect(x(history.redo(at(1)))).toBe(2);
    expect(history.redo(at(2))).toBeNull();
  });

  it("ignores changes nobody announced and actions that change nothing", () => {
    const history = newHistory();
    history.settle(at(9));
    act(history, at(0), { nodes: [{ ...node(5), selected: true, width: 200 }], edges: [] });

    expect(history.canUndo).toBe(false);
  });

  it("records a whole gesture as one step", () => {
    const history = newHistory();
    history.startGesture(at(0));
    history.settle(at(1));
    history.begin(at(1));
    history.settle(at(2));
    expect(history.undo(at(2))).toBeNull();
    history.endGesture();
    history.settle(at(3));

    expect(x(history.undo(at(3)))).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it("treats two announcements before the canvas changes as one step", () => {
    const history = newHistory();
    const before = at(0);
    history.begin(before);
    history.begin(before);
    history.settle({ nodes: [], edges: [] });

    expect(x(history.undo({ nodes: [], edges: [] }))).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it("clears redo on a new change, but not on a no-op", () => {
    const history = newHistory();
    act(history, at(0), at(1));
    history.undo(at(1));
    act(history, at(0), at(0));
    expect(history.canRedo).toBe(true);
    act(history, at(0), at(5));

    expect(history.canRedo).toBe(false);
  });

  it(`keeps at most ${HISTORY_LIMIT} undo steps, dropping the oldest`, () => {
    const history = newHistory();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) act(history, at(i), at(i + 1));

    let current = at(HISTORY_LIMIT + 5);
    let steps = 0;
    for (let previous = history.undo(current); previous; previous = history.undo(current)) {
      current = previous;
      steps++;
    }
    expect(steps).toBe(HISTORY_LIMIT);
    expect(x(current)).toBe(5);
  });

  it("records a replacement as one step after the earlier ones, even mid-drag", () => {
    const history = newHistory();
    const empty = { nodes: [], edges: [] };
    act(history, at(0), at(1));
    history.startGesture(at(1));
    history.replace(at(2), empty);

    expect(x(history.undo(empty))).toBe(2);
    expect(x(history.undo(at(2)))).toBe(1);
    expect(x(history.undo(at(1)))).toBe(0);
  });

  it("forgets everything on clear", () => {
    const history = newHistory();
    act(history, at(0), at(1));
    history.startGesture(at(1));
    history.clear();
    history.settle(at(2));

    expect(history.canUndo || history.canRedo).toBe(false);
  });
});

describe("restoreSnapshot", () => {
  it("keeps selection, size and label of nodes on screen and remeasures returning ones", () => {
    const live = { ...node(5, 10), selected: true, width: 200, height: 60 };
    live.data = { ...live.data, label: "Renamed" };
    const gone = { ...node(6), selected: true, width: 200, height: 60 };

    const { nodes } = restoreSnapshot({ nodes: [live], edges: [] }, { nodes: [node(5), gone], edges: [] });

    expect(nodes[0]).toMatchObject({ position: { x: 0 }, selected: true, width: 200, data: { label: "Renamed" } });
    expect(nodes[1].selected).toBe(false);
    expect(nodes[1].width).toBeUndefined();
  });
});

describe("historyShortcut", () => {
  const press = (key: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {}) =>
    historyShortcut({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

  it("maps the undo and redo keys only", () => {
    expect(press("z", { ctrlKey: true })).toBe("undo");
    expect(press("z", { metaKey: true })).toBe("undo");
    expect(press("Z", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(press("Z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(press("y", { ctrlKey: true })).toBe("redo");
    expect(press("y", { metaKey: true })).toBeNull();
    expect(press("z")).toBeNull();
    expect(press("z", { ctrlKey: true, altKey: true })).toBeNull();
  });
});
