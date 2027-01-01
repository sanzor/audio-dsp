import { useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Button } from "@/shared/ui/button";
import { useCreatorStore, isSourceDirty, isMetadataDirty } from "@/creator/state/CreatorStore";
import { dropSourceBackup } from "@/creator/state/sourceBackupSync";
import { useTransformDraftController } from "@/creator/controllers/TransformDraftController";

// Guards a select/create action blocked by unsaved primitive work (see
// CreatorStore.requestSelectTransform/requestCreateTransform): a dirty source
// buffer in the code editor, or a dirty name/description in the properties
// panel, which for a primitive is only stored through Save. Composite drafts
// are autosaved and never get here. The one exception is a composite's rename
// made before its graph has loaded, which can only be stayed on or discarded.
export function UnsavedCreatorChangesModal() {
  const [isSaving, setIsSaving] = useState(false);
  // Set only by the "nothing to save through" guard in handleSave below —
  // a manually-thrown bail-out there never touches saveMutation, so its own
  // isError/error state (rendered further down) would never reflect this
  // case. Cleared whenever the dialog is dismissed (Stay/Discard) or Save is
  // retried, so a stale message can't outlive the state that produced it.
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const pending = useCreatorStore((s) => s.pendingTransformAction);
  const editing = useCreatorStore((s) => s.editingTransformSource);
  const editingMetadata = useCreatorStore((s) => s.editingTransformMetadata);
  const resolvePendingTransformAction = useCreatorStore((s) => s.resolvePendingTransformAction);
  const resolveIfSaved = useCreatorStore((s) => s.resolvePendingTransformActionIfSaved);
  const cancelPendingTransformAction = useCreatorStore((s) => s.cancelPendingTransformAction);
  const markTransformSourceSaved = useCreatorStore((s) => s.markTransformSourceSaved);
  const markTransformMetadataSaved = useCreatorStore((s) => s.markTransformMetadataSaved);

  const sourceDirty = isSourceDirty(editing);
  const metadataDirty = isMetadataDirty(editingMetadata);

  // Save target is the transform being navigated AWAY from.
  const targetTransformId = editing?.transformId ?? editingMetadata?.transformId ?? -1;
  const { handleSaveAsync, saveMutation } = useTransformDraftController(targetTransformId);

  if (!pending || (!sourceDirty && !metadataDirty)) return null;

  const handleDiscard = () => {
    setBlockedMessage(null);
    if (editing && sourceDirty) dropSourceBackup(editing.transformId);
    resolvePendingTransformAction();
  };

  const handleStay = () => {
    setBlockedMessage(null);
    cancelPendingTransformAction();
  };

  const handleSave = async () => {
    setBlockedMessage(null);
    setIsSaving(true);
    try {
      const metadataPayload =
        metadataDirty && editingMetadata != null
          ? { name: editingMetadata.name, description: editingMetadata.description }
          : {};
      if (editing) {
        await handleSaveAsync({ source_code: editing.source, ...metadataPayload });
        markTransformSourceSaved(editing.transformId, editing.source);
      } else {
        // A composite's rename made before its graph loaded: there is nothing
        // to save it through yet. Say so rather than resolve and lose it.
        setBlockedMessage(
          "This transform hasn't finished loading yet — wait a moment and try Save again, or Discard to lose this edit."
        );
        return;
      }
      if (metadataDirty && editingMetadata != null) {
        markTransformMetadataSaved(targetTransformId, editingMetadata.name, editingMetadata.description);
      }
      // Delete/Backspace still reaches the canvas behind this dialog.
      resolveIfSaved();
    } catch {
      // Rejected (e.g. the source doesn't compile). The mutation's error is
      // rendered below; the dialog stays open so the user can go fix it (Stay)
      // or Discard.
    } finally {
      setIsSaving(false);
    }
  };

  const title = sourceDirty ? "Unsaved Transform Source" : "Unsaved Transform Metadata";
  const description = sourceDirty
    ? "You have unsaved changes to this transform's source. Save them before switching, or discard them."
    : "You have an unsaved name/description edit for this transform. Save it before switching, or discard it.";

  return (
    <Dialog open onOpenChange={handleStay}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <p className="text-sm text-muted-foreground">{description}</p>

        {blockedMessage ? (
          <span className="font-mono text-[10px]" style={{ color: "#ff6b6b" }}>
            {blockedMessage}
          </span>
        ) : (
          saveMutation.isError && (
            <span className="font-mono text-[10px]" style={{ color: "#ff6b6b" }}>
              {(saveMutation.error as Error | null)?.message}
            </span>
          )
        )}

        <DialogFooter>
          <Button variant="outline" onClick={handleStay} disabled={isSaving}>
            Stay
          </Button>
          <Button variant="outline" onClick={handleDiscard} disabled={isSaving}>
            Discard
          </Button>
          <Button onClick={() => void handleSave()} disabled={isSaving}>
            {isSaving ? "Saving..." : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
