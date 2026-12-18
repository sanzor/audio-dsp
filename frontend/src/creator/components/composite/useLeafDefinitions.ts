import { useMemo } from "react";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { useTransformDraftStore } from "@/creator/state/TransformDraftStore";
import { draftLeafDefinitions, mergeLeafDefinitions } from "@/creator/domain/leafDefinitions";

// Leaf definitions as the Creator sees them: shared published catalog,
// overlaid by the caller's own saved primitive drafts (draft wins). Kept
// creator-local -- the shared catalog store is never written with drafts.

export function getLeafDefinitions() {
  return mergeLeafDefinitions(
    useTransformStore.getState().definitions,
    draftLeafDefinitions(useTransformDraftStore.getState().drafts.values())
  );
}

export function useDraftLeafDefinitions() {
  const drafts = useTransformDraftStore((s) => s.drafts);
  return useMemo(() => draftLeafDefinitions(drafts.values()), [drafts]);
}

export function useLeafDefinitions() {
  const published = useTransformStore((s) => s.definitions);
  const draftDefs = useDraftLeafDefinitions();
  return useMemo(() => mergeLeafDefinitions(published, draftDefs), [published, draftDefs]);
}

export function useLeafDefinition(transformId: number) {
  return useLeafDefinitions().get(transformId);
}
