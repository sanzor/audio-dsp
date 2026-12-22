import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGetTransformDraft, apiResolveTransformDrafts } from "@/creator/api/TransformDraftsService";
import { useTransformDraftStore } from "@/creator/state/TransformDraftStore";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { useProjectStore } from "@/shared/auth/stores/projectStore";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import type { TransformDraftDefinition } from "@/creator/domain/TransformDraftDefinition";
import { draftToDefinition } from "@/creator/domain/draftToDefinition";
import { transformAccess, type TransformAccess } from "@/creator/domain/transformOwnership";
import { useListTransforms } from "@/shared/catalog/queries";

// Bucket 2 — a draft's currently-persisted name/description/source/metadata,
// as opposed to hooks/transforms/queries.ts's useGetTransformDefinition
// (bucket 3, only ever reflects what was last published). Mirrors that
// hook's auth/project-gated shape. Used by the Creator's properties panel
// to source the editable name/description fields; ports/params stay
// sourced from bucket-3 (unchanged, still compile-derived/read-only).
export const useGetTransformDraft = (transformId: number | null) => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  const resolvedId = transformId ?? -1;
  return useQuery<TransformDraftDefinition>({
    queryKey: [...QUERY_KEYS.transformDrafts.byId(resolvedId), activeProjectId ?? 0],
    queryFn: () => apiGetTransformDraft(resolvedId),
    enabled: transformId != null && Boolean(user && activeProjectId),
  });
};

// Batched draft fetch for the left transforms-sidebar — resolves every
// currently-listed transform's draft in one call, so the sidebar
// can merge in each row's possibly-Save-edited name/description without
// depending on any backend sync of `transform` itself. Mirrors
// hooks/transforms/queries.ts's useResolveTransformDefinitions
// (bucket 3) shape/pattern. `get_transform_drafts` fails the whole batch on
// the first access-denied id (see
// agents/decisions/0012-draft-name-description-editable.md's addendum) —
// callers must fall back to bucket-3 display on error, not blank the list.
export const useResolveTransformDrafts = (transformIds: number[]) => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  const sortedIds = [...new Set(transformIds)].sort((a, b) => a - b);
  const query = useQuery<TransformDraftDefinition[]>({
    queryKey: [...QUERY_KEYS.transformDrafts.resolve(sortedIds), activeProjectId ?? 0],
    queryFn: () => apiResolveTransformDrafts(sortedIds),
    enabled: sortedIds.length > 0 && Boolean(user && activeProjectId),
  });

  useEffect(() => {
    if (query.data) {
      for (const draft of query.data) {
        useTransformDraftStore.getState().upsertDraft(draft);
      }
    }
  }, [query.data]);

  return query;
};

// The selected transform as the Creator sees it, sourced from the
// draft (never the published-only GET /transforms/{id}, which 404s for a
// draft that was never published). Same shape as a published definition so
// components can read kind/source/ports/params/graph uniformly.
export const useSelectedTransformDefinition = (transformId: number | null) => {
  const query = useGetTransformDraft(transformId);
  const data = useMemo(
    () => (query.data && query.data.transform_id === transformId ? draftToDefinition(query.data) : undefined),
    [query.data, transformId]
  );
  return { data, isLoading: query.isLoading, error: query.error };
};

// Whether the signed-in user owns a listed transform. Drafts carry no owner,
// so it comes from the transform list.
export const useTransformAccess = (transformId: number | null): TransformAccess => {
  const userId = useAuthStore((state) => state.user?.id);
  const { data } = useListTransforms();
  const row = data?.find((t) => t.transform_id === transformId);
  return transformAccess(row?.owner_user_id, userId);
};
