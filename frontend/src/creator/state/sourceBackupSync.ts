// Keeps the browser backup of unsaved primitive source in step with the buffer.
import {
  removeBackups,
  removeCurrentBackup,
  writeBackup,
  type BackupStorage,
} from "@/creator/domain/sourceBackup";
import { isSourceDirty, useCreatorStore, type EditingTransformSource } from "@/creator/state/CreatorStore";
import { useAuthStore } from "@/shared/auth/stores/authStore";

const DEBOUNCE_MS = 500;

/** localStorage, or null where even reading the property throws. */
export function backupStorage(): BackupStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

let pending: { userId: string; editing: EditingTransformSource } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function cancelWrite() {
  if (timer != null) clearTimeout(timer);
  timer = null;
  pending = null;
}

export function flushSourceBackup() {
  const write = pending;
  cancelWrite();
  const storage = backupStorage();
  if (!write || !storage) return;
  const { transformId, source, originalSource } = write.editing;
  writeBackup(storage, write.userId, transformId, { source, savedSource: originalSource, at: Date.now() });
}

/** Discarded or deleted: no backup of this transform remains. */
export function dropSourceBackup(transformId: number) {
  if (pending?.editing.transformId === transformId) cancelWrite();
  const userId = useAuthStore.getState().user?.id;
  const storage = backupStorage();
  if (userId != null && storage) removeBackups(storage, userId, transformId);
}

useCreatorStore.subscribe((state, previousState) => {
  const editing = state.editingTransformSource;
  const previous = previousState.editingTransformSource;
  if (editing === previous) return;
  const userId = useAuthStore.getState().user?.id;
  if (userId == null) return;

  const same = editing != null && previous != null && editing.transformId === previous.transformId;
  // Another buffer replaced this one: write what is still waiting.
  if (!same) flushSourceBackup();
  if (!editing) return;

  const saved = same && editing.originalSource !== previous.originalSource;
  if (saved) dropSourceBackup(editing.transformId);
  if (isSourceDirty(editing)) {
    pending = { userId, editing };
    if (timer != null) clearTimeout(timer);
    timer = setTimeout(flushSourceBackup, DEBOUNCE_MS);
  } else if (same && isSourceDirty(previous)) {
    // Undone back to the saved source. A freshly loaded buffer is also clean,
    // and must leave the backup for the restore offer.
    if (pending?.editing.transformId === editing.transformId) cancelWrite();
    const storage = backupStorage();
    if (storage && !saved) removeCurrentBackup(storage, userId, editing.transformId);
  }
});
