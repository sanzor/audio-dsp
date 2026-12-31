import { beforeEach, describe, expect, it } from "vitest";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";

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
