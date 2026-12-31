import { beforeEach, describe, expect, it } from "vitest";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";

const store = () => useCompositeCanvasStore.getState();
const graph = () => store().editingGraph!;
const steps = () => store().history.past.length;
const open = (transformId: number) => store().beginEditingCompositeGraph(transformId, undefined, new Map());
const addInput = () => store().addIoNode("input", { x: 0, y: 0 });
const addOutput = () => store().addIoNode("output", { x: 100, y: 0 });
const wire = (from: number, to: number) => ({ from_node_id: from, from_port: "signal", to_node_id: to, to_port: "signal" });
const move = (nodeId: number, x: number, dragging: boolean) =>
  store().moveNodes([{ nodeId, position: { x, y: 0 } }], dragging);

describe("CompositeCanvasStore undo/redo", () => {
  beforeEach(() => {
    store().reset();
    open(1);
  });

  it("undoes and redoes adding, connecting, disconnecting, renaming and disabling", () => {
    const states = [graph()];
    const from = addInput();
    states.push(graph());
    const to = addOutput();
    states.push(graph());
    store().addEdge(wire(from, to));
    states.push(graph());
    store().removeElements([], [...graph().edges.keys()]);
    states.push(graph());
    store().renameIoNode(from, "dry");
    states.push(graph());
    store().toggleNodeDisabled(from);
    states.push(graph());
    expect(steps()).toBe(6);

    for (let i = states.length - 2; i >= 0; i--) {
      store().undo();
      expect(graph().nodes).toBe(states[i].nodes);
      expect(graph().edges).toBe(states[i].edges);
      expect(graph().disabledNodes).toBe(states[i].disabledNodes);
    }
    for (let i = 1; i < states.length; i++) {
      store().redo();
      expect(graph().nodes).toBe(states[i].nodes);
      expect(graph().edges).toBe(states[i].edges);
      expect(graph().disabledNodes).toBe(states[i].disabledNodes);
    }
  });

  it("records a whole drag as one step", () => {
    const id = addInput();
    move(id, 10, true);
    move(id, 20, true);
    store().endDrag();
    expect(steps()).toBe(2);
    store().undo();
    expect(graph().nodes.get(id)!.position.x).toBe(0);
  });

  it("records nothing for a drag that returns to where it started, and keeps redo", () => {
    const id = addInput();
    addOutput();
    store().undo();
    move(id, 10, true);
    move(id, 0, true);
    store().endDrag();
    expect(steps()).toBe(1);
    expect(store().history.future).toHaveLength(1);
  });

  it("records a held arrow key as one step, and each press separately", () => {
    const a = addInput();
    const b = addOutput();
    // As React Flow reports a press: a finished move, repeated while held.
    const nudge = (repeat: boolean, x: number) => {
      store().holdArrowKey(repeat);
      store().moveNodes([{ nodeId: a, position: { x, y: 0 } }, { nodeId: b, position: { x: 100 + x, y: 0 } }], false);
      store().endDrag();
    };
    nudge(false, 5);
    nudge(true, 10);
    nudge(true, 15);
    store().releaseArrowKey();
    nudge(false, 20);
    store().releaseArrowKey();
    expect(steps()).toBe(4);
    store().undo();
    expect(graph().nodes.get(a)!.position.x).toBe(15);
    store().undo();
    expect(graph().nodes.get(a)!.position.x).toBe(0);
    expect(graph().nodes.get(b)!.position.x).toBe(100);
  });

  it("keeps later edits separate when the key release is missed", () => {
    const id = addInput();
    const press = (x: number) => {
      store().holdArrowKey(false);
      move(id, x, false);
      store().endDrag();
    };
    press(5);
    press(10);
    expect(steps()).toBe(2);
    addOutput();
    expect(steps()).toBe(4);
    move(id, 40, true);
    store().endDrag();
    expect(steps()).toBe(5);
  });

  it("deletes several nodes and their wires in one step", () => {
    const from = addInput();
    const to = addOutput();
    store().addEdge(wire(from, to));
    store().removeElements([from, to], [...graph().edges.keys()]);
    expect(steps()).toBe(4);
    store().undo();
    expect(graph().nodes.size).toBe(2);
    expect(graph().edges.size).toBe(1);
  });

  it("does not count actions that change nothing", () => {
    const from = addInput();
    const to = addOutput();
    store().addEdge(wire(from, to));
    const before = graph();
    store().addEdge(wire(from, to));
    store().renameIoNode(from, "input_1");
    store().renameIoNode(from, "output_1");
    store().removeElements([99], ["nope"]);
    store().toggleNodeDisabled(99);
    move(from, 0, false);
    store().endDrag();
    expect(graph()).toBe(before);
    expect(steps()).toBe(3);
  });

  it("does not count selection, and it does not mark the graph dirty", () => {
    const id = addInput();
    store().markSaved(graph().revision);
    store().setFlowSelected([{ id, selected: true }], []);
    store().selectNode(id);
    expect(steps()).toBe(1);
    expect(store().isDirty()).toBe(false);
  });

  it("keeps the selection through moves and undo, and drops it with the node", () => {
    const id = addInput();
    store().setFlowSelected([{ id, selected: true }], []);
    move(id, 10, true);
    store().endDrag();
    store().undo();
    expect(store().flowSelection.nodes.has(id)).toBe(true);
    store().undo();
    expect(store().flowSelection.nodes.size).toBe(0);
  });

  it("clears redo on a new change", () => {
    addInput();
    store().undo();
    addOutput();
    expect(store().history.future).toHaveLength(0);
  });

  it("never reuses a node id after undo", () => {
    const first = addInput();
    store().undo();
    expect(addInput()).toBeGreaterThan(first);
  });

  it("gives an undo a new revision, so an in-flight save does not mark it saved", () => {
    addInput();
    addOutput();
    const sent = graph().revision;
    store().undo();
    expect(graph().revision).toBeGreaterThan(sent);
    const history = store().history;
    store().markSaved(sent);
    expect(store().isDirty()).toBe(true);
    expect(store().history).toBe(history);
  });

  it("clears the history when another composite is opened", () => {
    addInput();
    open(2);
    expect(steps()).toBe(0);
    addInput();
    store().reset();
    expect(steps()).toBe(0);
  });
});
