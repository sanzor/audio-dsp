import { beforeEach, describe, expect, it } from "vitest";
import { isMetadataDirty, isSourceDirty, useCreatorStore } from "./CreatorStore";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";

const store = () => useCreatorStore.getState();
const composite = () => useCompositeCanvasStore.getState();

beforeEach(() => {
  composite().reset();
  useCreatorStore.setState({
    selectedTransformId: 1,
    editingTransformSource: null,
    editingTransformMetadata: null,
    pendingTransformAction: null,
    createTransformOpen: false,
  });
});

describe("finished saves of the source and metadata buffers", () => {
  it("leaves source typed during the save unsaved", () => {
    store().beginEditingTransformSource(1, "a");
    store().updateEditingTransformSource("ab");
    store().updateEditingTransformSource("abc");
    store().markTransformSourceSaved(1, "ab");
    expect(store().editingTransformSource?.source).toBe("abc");
    expect(isSourceDirty(store().editingTransformSource)).toBe(true);
  });

  it("leaves a name typed during the save unsaved", () => {
    store().beginEditingTransformMetadata(1, "a", "");
    store().updateEditingTransformMetadata({ name: "abc" });
    store().markTransformMetadataSaved(1, "ab", "");
    expect(store().editingTransformMetadata?.name).toBe("abc");
    expect(isMetadataDirty(store().editingTransformMetadata)).toBe(true);
  });

  it("ignores a save of a transform that is no longer open", () => {
    store().beginEditingTransformSource(2, "b");
    store().beginEditingTransformMetadata(2, "b", "");
    store().markTransformSourceSaved(1, "a");
    store().markTransformMetadataSaved(1, "a", "");
    expect(isSourceDirty(store().editingTransformSource)).toBe(false);
    expect(isMetadataDirty(store().editingTransformMetadata)).toBe(false);
  });
});

describe("resolvePendingTransformActionIfSaved", () => {
  const openDirtyCompositeAndSwitch = () => {
    composite().beginEditingCompositeGraph(1, undefined, new Map());
    composite().addIoNode("input", { x: 0, y: 0 });
    store().requestSelectTransform(2);
  };

  it("continues once everything is saved", () => {
    openDirtyCompositeAndSwitch();
    composite().markSaved(composite().editingGraph!.revision);
    store().resolvePendingTransformActionIfSaved();
    expect(store().selectedTransformId).toBe(2);
    expect(store().pendingTransformAction).toBeNull();
  });

  it("keeps the graph open when it changed after the save was sent", () => {
    openDirtyCompositeAndSwitch();
    const sent = composite().editingGraph!.revision;
    composite().removeNode(1);
    composite().markSaved(sent);
    store().resolvePendingTransformActionIfSaved();
    expect(store().selectedTransformId).toBe(1);
    expect(composite().editingGraph?.transformId).toBe(1);
    expect(store().pendingTransformAction).toEqual({ kind: "select", transformId: 2 });
  });
});
