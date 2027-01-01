import { useSyncExternalStore } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  apiCreateTransform,
  apiSaveTransform,
  apiValidateTransformSourceCode,
  apiValidateCompositeGraph,
  apiPublishTransform,
  apiDeleteTransform,
  type CreateTransformParams,
  type SaveDraftParams,
  type PublishDraftParams,
  type PublishDraftResponse,
} from "@/creator/api/TransformDraftsService";
import { applySavedDraft } from "./applySavedDraft";
import { saveMutationKey } from "./saveMutationKey";
import { compositeAutosaver } from "@/creator/state/compositeAutosave";
import type { CompositeGraphDefinition } from "@/shared/domain/Transform/CompositeGraphDefinition";
import { useTransformDraftStore } from "@/creator/state/TransformDraftStore";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import { normalizeTransformDefinition } from "@/shared/catalog/TransformService";
import { useTransformStore } from "@/shared/catalog/TransformStore";

export function useCreateTransform() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (params: CreateTransformParams) => apiCreateTransform(params),
    onSuccess: (draft) => {
      useTransformDraftStore.getState().upsertDraft(draft);
      qc.invalidateQueries({ queryKey: QUERY_KEYS.transforms.all() });
    },
  });
}

// Bucket 2 — save (primitive source, and what the unsaved-changes prompt
// sends). Composite drafts save through compositeAutosaver instead.
// `{source_code}` compiles synchronously server-side and rejects the whole save
// if it doesn't build.
export { applySavedDraft };

// How many saves of this transform are running, also ones started before it was
// last reopened. Not useIsMutating: that keeps the previous key's count until the
// cache next changes.
export function useSavesRunning(transformId: number) {
  const qc = useQueryClient();
  return useSyncExternalStore(
    (onChange) => qc.getMutationCache().subscribe(onChange),
    () => qc.isMutating({ mutationKey: saveMutationKey(transformId), exact: true }),
  );
}

export function useSaveTransform(transformId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: saveMutationKey(transformId),
    mutationFn: (params: SaveDraftParams) => apiSaveTransform(transformId, params),
    onSuccess: (draft) => applySavedDraft(qc, draft),
  });
}

// Standalone compile check (the code editor's "Check" button) — doesn't
// save. Replaces the removed ticket-based Compile flow; reuses the same
// synchronous compiler diagnostics Save's own rejection surfaces.
export function useValidateTransformSourceCode(transformId: number) {
  return useMutation({
    mutationFn: (source_code: string) => apiValidateTransformSourceCode(transformId, source_code),
  });
}

// Standalone composite graph validation (the composite canvas's "Validate"
// button) — validates the live in-progress canvas graph, not whatever's
// persisted. Doesn't save or persist anything; the resulting ports are
// transient/display-only.
export function useValidateCompositeGraph(transformId: number) {
  return useMutation({
    mutationFn: (graph: CompositeGraphDefinition) => apiValidateCompositeGraph(transformId, graph),
  });
}

// Bucket 2 — publish (route lives under /draft_transforms/*, despite the
// name). Bundles whatever's currently saved into the live artifact; never
// compiles. Takes the discriminated union PublishDraftParams — each call
// site already knows its own kind and passes {kind: "primitive"} or
// {kind: "composite"}.
export const publishMutationKey = (transformId: number) => ["publish-transform", transformId];

// The autosaver sends nothing for a composite until its publish ends, so one
// with no answer is given up on.
export const PUBLISH_TIMEOUT_MS = 60_000;

class PublishUnansweredError extends Error {
  constructor() {
    super(
      "Publishing got no answer from the server. It may still have been published: check the version before trying again.",
    );
  }
}

async function publishWithTimeout(transformId: number, params: PublishDraftParams) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new PublishUnansweredError()), PUBLISH_TIMEOUT_MS);
  try {
    return await apiPublishTransform(transformId, params, abort.signal);
  } finally {
    clearTimeout(timer);
  }
}

function refreshPublished(qc: QueryClient, transformId: number) {
  qc.invalidateQueries({ queryKey: QUERY_KEYS.transforms.all() });
  qc.invalidateQueries({ queryKey: QUERY_KEYS.transforms.byId(transformId) });
  // Composite leaf definitions come from the batched resolve.
  qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === "transform" && q.queryKey[1] === "resolve" });
}

// The key makes React Query drop a publish result or error when the hook moves
// to another transform, and leaves a pending publish with its own options.
export function publishTransformOptions(qc: QueryClient, transformId: number) {
  return {
    mutationKey: publishMutationKey(transformId),
    // A composite is published as it is on screen: saved first, and nothing newer
    // is sent until the publish is done.
    mutationFn: (params: PublishDraftParams) =>
      params.kind === "composite"
        ? compositeAutosaver.saveThen(transformId, () => publishWithTimeout(transformId, params))
        : apiPublishTransform(transformId, params),
    onSuccess: (published: PublishDraftResponse) => {
      // The catalog may hold the previous version, and nothing refetches a
      // definition it already has.
      useTransformStore.getState().upsertDefinition(normalizeTransformDefinition(published));
      refreshPublished(qc, transformId);
    },
    onError: (error: Error) => {
      // The server may have published all the same.
      if (error instanceof PublishUnansweredError) refreshPublished(qc, transformId);
    },
  };
}

export function usePublishTransform(transformId: number) {
  const qc = useQueryClient();
  return useMutation(publishTransformOptions(qc, transformId));
}

// Draft deletion — only allowed server-side for transforms that have never
// been published; the backend returns 409 otherwise (surfaced as
// mutation.error.message). See
// agents/decisions/0002-transform-draft-lifecycle-decisions.md.
export function useDeleteTransform() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (transformId: number) => apiDeleteTransform(transformId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.transforms.all() });
    },
  });
}
