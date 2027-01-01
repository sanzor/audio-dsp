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
  const openDirtySourceAndSwitch = () => {
    store().beginEditingTransformSource(1, "a");
    store().updateEditingTransformSource("ab");
    store().requestSelectTransform(2);
  };

  it("continues once everything is saved", () => {
    openDirtySourceAndSwitch();
    store().markTransformSourceSaved(1, "ab");
    store().resolvePendingTransformActionIfSaved();
    expect(store().selectedTransformId).toBe(2);
    expect(store().pendingTransformAction).toBeNull();
  });

  it("keeps the source open when it changed after the save was sent", () => {
    openDirtySourceAndSwitch();
    store().updateEditingTransformSource("abc");
    store().markTransformSourceSaved(1, "ab");
    store().resolvePendingTransformActionIfSaved();
    expect(store().selectedTransformId).toBe(1);
    expect(store().pendingTransformAction).toEqual({ kind: "select", transformId: 2 });
  });
});

describe("composite drafts", () => {
  const openRenamedDirtyComposite = () => {
    composite().beginEditingCompositeGraph(1, undefined, new Map());
    composite().addIoNode("input", { x: 0, y: 0 });
    store().beginEditingTransformMetadata(1, "a", "");
    store().updateEditingTransformMetadata({ name: "b" });
  };

  it("never holds a switch or a create back: they are autosaved", () => {
    openRenamedDirtyComposite();
    store().requestSelectTransform(2);
    expect(store().pendingTransformAction).toBeNull();
    expect(store().selectedTransformId).toBe(2);

    openRenamedDirtyComposite();
    store().requestCreateTransform();
    expect(store().pendingTransformAction).toBeNull();
    expect(store().createTransformOpen).toBe(true);
  });

  it("still asks about a primitive's unsaved name", () => {
    composite().reset();
    store().beginEditingTransformMetadata(1, "a", "");
    store().updateEditingTransformMetadata({ name: "b" });
    store().requestSelectTransform(2);
    expect(store().pendingTransformAction).toEqual({ kind: "select", transformId: 2 });
  });
});

describe("source dirtiness and line endings", () => {
  const editing = (originalSource: string, source: string) => ({ transformId: 1, originalSource, source });

  it.each([
    ["LF saved, CRLF in the editor", "a\nb\n", "a\r\nb\r\n"],
    ["CRLF saved, LF in the editor", "a\r\nb\r\n", "a\nb\n"],
    ["mixed endings saved, one style in the editor", "a\r\nb\nc\n", "a\nb\nc\n"],
    ["a lone CR saved", "a\rb", "a\r\nb"],
  ])("is clean: %s", (_name, saved, current) => {
    expect(isSourceDirty(editing(saved, current))).toBe(false);
  });

  it.each([
    ["changed text", "a\nb\n", "a\r\nbx\r\n"],
    ["an added blank line", "a\nb", "a\r\n\r\nb"],
    ["a removed line break", "a\nb", "ab"],
  ])("is dirty: %s", (_name, saved, current) => {
    expect(isSourceDirty(editing(saved, current))).toBe(true);
  });

  it("switches transforms without asking when only line endings differ", () => {
    store().beginEditingTransformSource(1, "a\nb\n");
    store().updateEditingTransformSource("a\r\nb\r\n");
    store().requestSelectTransform(2);
    expect(store().pendingTransformAction).toBeNull();
    expect(store().selectedTransformId).toBe(2);
  });
});
