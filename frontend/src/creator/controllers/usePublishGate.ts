// Decides when Publish is allowed and when a finished publish is confirmed.
// Publish takes the last SAVED draft, so it is held back while anything shown
// on screen is not saved yet.
import { useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { publishMutationKey } from "@/creator/api/transform-drafts/mutations";

interface PublishStatusInput {
  transformId: number | null;
  unsaved: boolean;
  saving: boolean;
  publishing: boolean;
  published: { transform_id: number; version?: number | null } | undefined;
  editedSincePublish: boolean;
}

export interface PublishStatus {
  disabled: boolean;
  publishing: boolean;
  blockedReason: string | null;
  confirmation: string | null;
}

export function publishStatus(input: PublishStatusInput): PublishStatus {
  const { transformId, unsaved, saving, publishing, published, editedSincePublish } = input;
  const blockedReason = saving ? "Wait for the save to finish" : unsaved ? "Save before publishing" : null;
  // A result for another transform is never confirmed here.
  const confirmed =
    published != null && published.transform_id === transformId && !publishing && !unsaved && !editedSincePublish;
  return {
    disabled: transformId == null || publishing || blockedReason != null,
    publishing,
    blockedReason,
    confirmation: confirmed ? `Published ✓${published.version != null ? ` v${published.version}` : ""}` : null,
  };
}

export function usePublishGate(input: Omit<PublishStatusInput, "publishing" | "editedSincePublish">) {
  // Counted per transform, so a publish still running shows after switching
  // away and back.
  const publishing = useIsMutating({ mutationKey: publishMutationKey(input.transformId ?? -1), exact: true }) > 0;
  // Stays set once anything is edited, so saving or undoing back doesn't bring
  // the confirmation back.
  const [editedSincePublish, setEditedSincePublish] = useState(false);
  if (input.unsaved && !editedSincePublish) setEditedSincePublish(true);

  return {
    ...publishStatus({ ...input, publishing, editedSincePublish }),
    startPublish: () => setEditedSincePublish(false),
  };
}
