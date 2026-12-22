import { useMemo } from "react";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { usePublishedTransforms } from "@/shared/catalog/queries";
import { useTransformDraftStore } from "@/creator/state/TransformDraftStore";
import { draftLeafDefinitions, mergeLeafDefinitions } from "@/creator/domain/leafDefinitions";

// Leaf definitions as the Creator sees them: the shared published catalog,
// plus saved drafts of never-published primitives. Kept creator-local -- the
// shared catalog store is never written with drafts.

/** Ids with a published version; undefined until the list has loaded. */
export function usePublishedIds() {
  const { data } = usePublishedTransforms();
  return useMemo(() => (data ? new Set(data.map((t) => t.transform_id)) : undefined), [data]);
}

export function useDraftLeafDefinitions() {
  const drafts = useTransformDraftStore((s) => s.drafts);
  const publishedIds = usePublishedIds();
  return useMemo(() => draftLeafDefinitions(drafts.values(), publishedIds), [drafts, publishedIds]);
}

export function useLeafDefinitions() {
  const published = useTransformStore((s) => s.definitions);
  const draftDefs = useDraftLeafDefinitions();
  return useMemo(() => mergeLeafDefinitions(published, draftDefs), [published, draftDefs]);
}

export function useLeafDefinition(transformId: number) {
  return useLeafDefinitions().get(transformId);
}
