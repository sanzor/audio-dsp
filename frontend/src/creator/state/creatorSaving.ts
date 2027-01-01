// What keeps unsaved Creator work safe for as long as the app is open, also
// after the Creator screen is left: warning on closing the tab, retrying when
// back online, and dropping everything when the user changes.
import type { QueryClient } from "@tanstack/react-query";
import { saveMutationKeyPrefix } from "@/creator/api/transform-drafts/saveMutationKey";
import { compositeAutosaver, connectCompositeAutosave, dropCompositeAutosave } from "@/creator/state/compositeAutosave";
import { useCompositeCanvasStore } from "@/creator/state/CompositeCanvasStore";
import { isMetadataDirty, isSourceDirty, useCreatorStore } from "@/creator/state/CreatorStore";
import { flushSourceBackup } from "@/creator/state/sourceBackupSync";
import { useTransformDraftStore } from "@/creator/state/TransformDraftStore";
import { useAuthStore } from "@/shared/auth/stores/authStore";

export function hasUnsavedCreatorWork(qc: QueryClient): boolean {
  const { editingTransformSource, editingTransformMetadata } = useCreatorStore.getState();
  return (
    compositeAutosaver.hasUnsaved() ||
    isSourceDirty(editingTransformSource) ||
    isMetadataDirty(editingTransformMetadata) ||
    qc.isMutating({ mutationKey: saveMutationKeyPrefix }) > 0
  );
}

/** Forgets the previous user's work, so none of it is sent as someone else. */
export function dropCreatorWork() {
  // A source edit still waiting to be backed up belongs to the previous user.
  flushSourceBackup();
  dropCompositeAutosave(() => {
    useCompositeCanvasStore.getState().reset();
    useCreatorStore.setState({
      selectedTransformId: null,
      editingTransformSource: null,
      editingTransformMetadata: null,
      sourceRestore: null,
      pendingTransformAction: null,
      createTransformOpen: false,
    });
    useTransformDraftStore.getState().clear();
  });
}

let started = false;

export function startCreatorSaving(qc: QueryClient) {
  connectCompositeAutosave(qc);
  if (started) return;
  started = true;

  useAuthStore.subscribe((state, previous) => {
    if (previous.user != null && state.user?.id !== previous.user.id) dropCreatorWork();
  });
  window.addEventListener("online", () => compositeAutosaver.retryNow());
  window.addEventListener("pagehide", flushSourceBackup);
  window.addEventListener("beforeunload", (event) => {
    flushSourceBackup();
    // An ended session redirects to the login page; don't hold that up.
    if (useAuthStore.getState().user == null || !hasUnsavedCreatorWork(qc)) return;
    event.preventDefault();
    event.returnValue = "";
  });
}
