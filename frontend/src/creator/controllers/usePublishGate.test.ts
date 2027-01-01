import { describe, expect, it } from "vitest";
import { publishStatus } from "./usePublishGate";
import { isMetadataDirty, isSourceDirty, useCreatorStore } from "@/creator/state/CreatorStore";
import { useCompositeCanvasStore } from "@/creator/state/CompositeCanvasStore";

const idle = {
  transformId: 1,
  unsaved: false,
  saving: false,
  publishing: false,
  published: undefined,
  editedSincePublish: false,
};

const metadataUnsaved = () => isMetadataDirty(useCreatorStore.getState().editingTransformMetadata);

// The same `unsaved` each toolbar hands to the gate, read from its stores.
const kinds = [
  {
    kind: "primitive",
    open: () => useCreatorStore.getState().beginEditingTransformSource(1, "fn a() {}"),
    edit: () => useCreatorStore.getState().updateEditingTransformSource("fn b() {}"),
    save: () => useCreatorStore.getState().markTransformSourceSaved(1, "fn b() {}"),
    unsaved: () => isSourceDirty(useCreatorStore.getState().editingTransformSource) || metadataUnsaved(),
  },
  {
    kind: "composite",
    open: () => useCompositeCanvasStore.getState().beginEditingCompositeGraph(1, undefined, new Map()),
    edit: () => useCompositeCanvasStore.getState().addIoNode("input", { x: 0, y: 0 }),
    save: () => {
      const store = useCompositeCanvasStore.getState();
      store.markSaved(store.editingGraph!.revision);
    },
    unsaved: () => useCompositeCanvasStore.getState().isDirty() || metadataUnsaved(),
  },
];

describe.each(kinds)("publishStatus for a $kind", ({ open, edit, save, unsaved }) => {
  const status = () => publishStatus({ ...idle, unsaved: unsaved() });

  it("holds Publish back until edits are saved", () => {
    useCreatorStore.setState({ editingTransformMetadata: null });
    open();
    expect(status()).toMatchObject({ disabled: false, blockedReason: null });
    edit();
    expect(status()).toMatchObject({ disabled: true, blockedReason: "Save before publishing" });
    save();
    expect(status()).toMatchObject({ disabled: false, blockedReason: null });
  });

  it("holds Publish back for an unsaved name, even with nothing else edited", () => {
    open();
    useCreatorStore.getState().beginEditingTransformMetadata(1, "gain", "");
    useCreatorStore.getState().updateEditingTransformMetadata({ name: "louder" });
    expect(status().blockedReason).toBe("Save before publishing");
    useCreatorStore.getState().markTransformMetadataSaved(1, "louder", "");
    expect(status().blockedReason).toBeNull();
  });
});

describe("publishStatus", () => {
  const published = { transform_id: 1, version: 3 };

  it("confirms with the version when the response has one", () => {
    expect(publishStatus({ ...idle, published }).confirmation).toBe("Published ✓ v3");
    expect(publishStatus({ ...idle, published: { transform_id: 1 } }).confirmation).toBe("Published ✓");
  });

  it("drops the confirmation after an edit, also once that edit is saved", () => {
    expect(publishStatus({ ...idle, published, unsaved: true, editedSincePublish: true }).confirmation).toBeNull();
    expect(publishStatus({ ...idle, published, editedSincePublish: true }).confirmation).toBeNull();
  });

  it("never confirms another transform's publish", () => {
    expect(publishStatus({ ...idle, transformId: 2, published }).confirmation).toBeNull();
  });

  it("is disabled while a save or a publish is running", () => {
    expect(publishStatus({ ...idle, saving: true })).toMatchObject({
      disabled: true,
      blockedReason: "Wait for the save to finish",
    });
    expect(publishStatus({ ...idle, publishing: true, published })).toMatchObject({
      disabled: true,
      confirmation: null,
    });
  });
});

describe("publishStatus for an autosaved composite", () => {
  it("is held back only by what saving cannot fix", () => {
    expect(publishStatus(idle)).toMatchObject({ disabled: false, blockedReason: null });
    expect(publishStatus({ ...idle, blocker: "Name cannot be empty" })).toMatchObject({
      disabled: true,
      blockedReason: "Name cannot be empty",
    });
  });
});
