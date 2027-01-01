import type { QueryClient } from "@tanstack/react-query";
import type { TransformDraftDefinition } from "@/creator/domain/TransformDraftDefinition";
import { useTransformDraftStore } from "@/creator/state/TransformDraftStore";
import { QUERY_KEYS } from "@/shared/api/queryKeys";

// A save may include a rename, so this refreshes every query backing a merged
// draft+published view: this draft's byId, the published byId, and all
// transformDrafts.resolve(...) keys (the sidebar's batched resolve, keyed by the
// full id list, hence the predicate).
// Takes the id from the saved draft: React Query gives a pending mutation the
// hook's latest options, so the hook's id may be a transform opened since.
export function applySavedDraft(qc: QueryClient, draft: TransformDraftDefinition) {
  const transformId = draft.transform_id;
  useTransformDraftStore.getState().upsertDraft(draft);
  // A closed transform isn't refetched until it is reopened, and it loads its
  // edit buffer from whatever is cached then.
  qc.setQueriesData({ queryKey: QUERY_KEYS.transformDrafts.byId(transformId) }, draft);
  qc.invalidateQueries({ queryKey: QUERY_KEYS.transforms.byId(transformId) });
  qc.invalidateQueries({ queryKey: QUERY_KEYS.transformDrafts.byId(transformId) });
  qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "transform-draft" && q.queryKey[1] === "resolve" });
}
