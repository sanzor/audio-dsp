import { create } from "zustand";
import { useCompositeCanvasStore } from "@/creator/state/CompositeCanvasStore";
import type { RestoreOffer } from "@/creator/domain/sourceBackup";

export interface EditingTransformSource {
  transformId: number;
  originalSource: string;
  source: string;
}

export interface EditingTransformMetadata {
  transformId: number;
  originalName: string;
  originalDescription: string;
  name: string;
  description: string;
}

export type PendingTransformAction =
  | { kind: "select"; transformId: number }
  | { kind: "create" };

interface CreatorState {
  selectedTransformId: number | null;
  // Unguarded — only for cases that are known not to conflict with an
  // in-progress edit (e.g. right after creating a brand new transform).
  setSelectedTransformId: (id: number | null) => void;

  // The live (possibly unsaved) source buffer for whichever transform is
  // currently open in the code editor. Lives here rather than as local
  // component state so the switch/create guards below can read it without a
  // callback into the editor component — mirrors UIStore's editingRegionBounds.
  editingTransformSource: EditingTransformSource | null;
  beginEditingTransformSource: (transformId: number, initialSource: string) => void;
  updateEditingTransformSource: (source: string) => void;
  // Advances the "saved" baseline to what was actually persisted, without
  // clobbering any further edits made while the save request was in flight.
  markTransformSourceSaved: (transformId: number, savedSource: string) => void;

  // Same pattern, mirrored for the properties panel's name/description
  // buffer — lets code-editor.tsx's Save Draft button flush a pending
  // metadata edit without a callback into the sibling panel component.
  editingTransformMetadata: EditingTransformMetadata | null;
  // `unsaved` holds values typed earlier and not stored yet (composites).
  beginEditingTransformMetadata: (
    transformId: number,
    initialName: string,
    initialDescription: string,
    unsaved?: { name?: string; description?: string }
  ) => void;
  updateEditingTransformMetadata: (patch: Partial<{ name: string; description: string }>) => void;
  markTransformMetadataSaved: (transformId: number, savedName: string, savedDescription: string) => void;

  // A browser backup of unsaved source, offered for the open primitive.
  sourceRestore: (RestoreOffer & { transformId: number }) | null;

  // Set when a select/create action was blocked by unsaved source changes;
  // the confirm modal resolves or cancels it.
  pendingTransformAction: PendingTransformAction | null;

  // Creator-owned modal state for the "create transform" dialog.
  createTransformOpen: boolean;
  openCreateTransform: () => void;
  closeCreateTransform: () => void;
  requestSelectTransform: (transformId: number) => void;
  requestCreateTransform: () => void;
  resolvePendingTransformAction: () => void;
  // For "Save, then continue": does nothing while anything is still unsaved.
  resolvePendingTransformActionIfSaved: () => void;
  cancelPendingTransformAction: () => void;
}

// Exported so the unsaved-changes modal can derive the same "is the code
// editor's buffer actually dirty" check without duplicating the comparison.
// Line endings don't count: the code editor rewrites them to one style (CRLF
// on Windows), so exact text could stay "changed" after undoing every edit.
const withLfEndings = (text: string) => text.replace(/\r\n?/g, "\n");
export const isSourceDirty = (editing: EditingTransformSource | null) =>
  editing != null && withLfEndings(editing.source) !== withLfEndings(editing.originalSource);

// Same pattern as isSourceDirty, mirrored for the metadata buffer.
export const isMetadataDirty = (editing: EditingTransformMetadata | null) =>
  editing != null &&
  (editing.name !== editing.originalName || editing.description !== editing.originalDescription);

// A composite's name/description is autosaved with its graph, so only a
// primitive's holds a switch back.
function metadataNeedsPrompt(editing: EditingTransformMetadata | null): boolean {
  const composite = useCompositeCanvasStore.getState().editingGraph;
  return isMetadataDirty(editing) && composite?.transformId !== editing?.transformId;
}

export const useCreatorStore = create<CreatorState>()((set, get) => {
  const closed = {
    editingTransformSource: null,
    editingTransformMetadata: null,
    sourceRestore: null,
    pendingTransformAction: null,
  };
  const applyTransformAction = (action: PendingTransformAction) => {
    useCompositeCanvasStore.getState().reset();
    if (action.kind === "select") {
      set({ selectedTransformId: action.transformId, ...closed });
    } else {
      set({ ...closed, createTransformOpen: true });
    }
  };

  return {
        selectedTransformId: null,
        setSelectedTransformId: (id) => set({ selectedTransformId: id }),

        editingTransformSource: null,
        beginEditingTransformSource: (transformId, initialSource) =>
          set({ editingTransformSource: { transformId, originalSource: initialSource, source: initialSource } }),
        updateEditingTransformSource: (source) =>
          set((state) => {
            if (!state.editingTransformSource) return {};
            return { editingTransformSource: { ...state.editingTransformSource, source } };
          }),
        markTransformSourceSaved: (transformId, savedSource) =>
          set((state) => {
            if (!state.editingTransformSource || state.editingTransformSource.transformId !== transformId) return {};
            return { editingTransformSource: { ...state.editingTransformSource, originalSource: savedSource } };
          }),

        editingTransformMetadata: null,
        beginEditingTransformMetadata: (transformId, initialName, initialDescription, unsaved) =>
          set({
            editingTransformMetadata: {
              transformId,
              originalName: initialName,
              originalDescription: initialDescription,
              name: unsaved?.name ?? initialName,
              description: unsaved?.description ?? initialDescription,
            },
          }),
        updateEditingTransformMetadata: (patch) =>
          set((state) => {
            if (!state.editingTransformMetadata) return {};
            return { editingTransformMetadata: { ...state.editingTransformMetadata, ...patch } };
          }),
        markTransformMetadataSaved: (transformId, savedName, savedDescription) =>
          set((state) => {
            if (!state.editingTransformMetadata || state.editingTransformMetadata.transformId !== transformId) return {};
            return {
              editingTransformMetadata: {
                ...state.editingTransformMetadata,
                originalName: savedName,
                originalDescription: savedDescription,
              },
            };
          }),

        sourceRestore: null,
        pendingTransformAction: null,
        createTransformOpen: false,
        openCreateTransform: () => set({ createTransformOpen: true }),
        closeCreateTransform: () => set({ createTransformOpen: false }),
        // Composite drafts never hold a switch back: they are saved on leaving.
        requestSelectTransform: (transformId) => {
          const state = get();
          if (state.selectedTransformId === transformId) return;

          const editing = state.editingTransformSource;
          const leavingEditedTransform = editing != null && editing.transformId !== transformId;

          const editingMetadata = state.editingTransformMetadata;
          const leavingEditedMetadata = editingMetadata != null && editingMetadata.transformId !== transformId;

          if (
            (leavingEditedTransform && isSourceDirty(editing)) ||
            (leavingEditedMetadata && metadataNeedsPrompt(editingMetadata))
          ) {
            set({ pendingTransformAction: { kind: "select", transformId } });
            return;
          }
          applyTransformAction({ kind: "select", transformId });
        },

        requestCreateTransform: () => {
          const { editingTransformSource, editingTransformMetadata } = get();
          if (isSourceDirty(editingTransformSource) || metadataNeedsPrompt(editingTransformMetadata)) {
            set({ pendingTransformAction: { kind: "create" } });
            return;
          }
          applyTransformAction({ kind: "create" });
        },

        resolvePendingTransformAction: () => {
          const pending = get().pendingTransformAction;
          if (pending) applyTransformAction(pending);
        },

        resolvePendingTransformActionIfSaved: () => {
          const { editingTransformSource, editingTransformMetadata, resolvePendingTransformAction } = get();
          if (isSourceDirty(editingTransformSource) || metadataNeedsPrompt(editingTransformMetadata)) return;
          resolvePendingTransformAction();
        },

        cancelPendingTransformAction: () => set({ pendingTransformAction: null }),
  };
});
