import { beforeEach, describe, expect, it } from "vitest";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";
import type { CompositeGraphDefinition } from "@/shared/domain/Transform/CompositeGraphDefinition";

const store = () => useCompositeCanvasStore.getState();
const open = (transformId: number) => store().beginEditingCompositeGraph(transformId, undefined, new Map());
const edit = () => store().addIoNode("input", { x: 0, y: 0 });
// What a save reads at the moment it sends the graph.
const sentRevision = () => store().editingGraph!.revision;

describe("CompositeCanvasStore.markSaved", () => {
  beforeEach(() => store().reset());

  it("marks the graph saved when nothing changed during the save", () => {
    open(1);
    edit();
    store().markSaved(sentRevision());
    expect(store().isDirty()).toBe(false);
  });

  it("leaves edits made during the save unsaved", () => {
    open(1);
    edit();
    const sent = sentRevision();
    edit();
    store().markSaved(sent);
    expect(store().isDirty()).toBe(true);
  });

  it("does not touch another composite opened before the save finished", () => {
    open(1);
    edit();
    const sent = sentRevision();
    open(2);
    edit();
    const before = store().editingGraph;
    store().markSaved(sent);
    expect(store().editingGraph).toBe(before);
    expect(store().isDirty()).toBe(true);
  });

  it("ignores a save sent before the same composite was reopened", () => {
    open(1);
    edit();
    edit();
    const sent = sentRevision();
    open(2);
    open(1);
    const reopened = store().editingGraph;
    store().markSaved(sent);
    expect(store().editingGraph).toBe(reopened);
    // As many edits as the old session had must not count as saved.
    edit();
    edit();
    expect(store().isDirty()).toBe(true);
  });

  it("does not move the saved revision back when an older save finishes last", () => {
    open(1);
    edit();
    const older = sentRevision();
    edit();
    store().markSaved(sentRevision());
    store().markSaved(older);
    expect(store().isDirty()).toBe(false);
  });
});

describe("CompositeCanvasStore and the stored graph", () => {
  beforeEach(() => store().reset());

  const draft: CompositeGraphDefinition = {
    nodes: [
      { node_id: 1, node_kind: "input", name: "in", position: { x: 0, y: 0 } },
      { node_id: 2, node_kind: "composite", transform_id: 9, position: { x: 1, y: 0 }, disabled: true },
      { node_id: 3, node_kind: "primitive", transform_id: 8, position: { x: 2, y: 0 } },
    ],
    edges: [{ from_node_id: 1, from_port: "signal", to_node_id: 2, to_port: "In" }],
  };

  it("keeps disabled nodes with their wires, and each leaf's loaded kind", () => {
    // No leaf definition is loaded here.
    store().beginEditingCompositeGraph(1, draft, new Map(draft.nodes.map((n) => [n.node_id, n.position])));
    expect([...store().editingGraph!.disabledNodes]).toEqual([2]);
    expect(store().isDirty()).toBe(false);
    expect(store().toGraphDefinition()).toEqual(draft);
    // Omitted when enabled.
    store().toggleNodeDisabled(2);
    expect(store().toGraphDefinition().nodes[1]).not.toHaveProperty("disabled");
  });
});
