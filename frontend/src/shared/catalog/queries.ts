import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  apiGetTransformBinaries,
  apiGetTransformDefinition,
  apiGetTransformSummaries,
  apiGetPublishedTransformSummaries,
  apiResolveTransformDefinitions,
} from "@/shared/catalog/TransformService";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { missingBinaries, useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { useProjectStore } from "@/shared/auth/stores/projectStore";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

function useTransformBinaries(transformIds: number[]) {
  const definitions = useTransformStore((s) => s.definitions)
  const binaries = useWasmBinaryStore((s) => s.binaries)
  const versions = useWasmBinaryStore((s) => s.versions)

  const missing = useMemo(
    () => missingBinaries(transformIds, definitions, binaries, versions),
    [transformIds, definitions, binaries, versions],
  )

  const query = useQuery({
    queryKey: QUERY_KEYS.transforms.wasmBatch(missing),
    queryFn: () => apiGetTransformBinaries(missing),
    enabled: missing.length > 0,
    // The key names exact versions, which never change.
    staleTime: Infinity,
  })

  useEffect(() => {
    if (!query.data) return
    for (const { transform_id, bytes, version } of query.data) {
      useWasmBinaryStore.getState().setBinary(transform_id, bytes, version)
    }
  }, [query.data])

  return query
}

export function usePreloadBinaries(transformIds: number[]) {
  return useTransformBinaries(transformIds)
}

// Every transform the caller may use, drafts included. The endpoint is not
// paginated, so this is the whole list: ownership lookups and the Creator's
// Mine / Everyone's grouping need all of it.
export const useListTransforms = () => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  const query = useQuery({
    queryKey: [...QUERY_KEYS.transforms.all(), activeProjectId ?? 0],
    queryFn: () => apiGetTransformSummaries(),
    enabled: Boolean(user && activeProjectId),
  });

  useEffect(() => {
    if (query.data) {
      useTransformStore.getState().setSummaries(query.data);
    }
  }, [query.data]);

  return query;
};

// "The store" — the composite canvas's draggable leaf list. Published
// transforms only (see apiGetPublishedTransformSummaries's doc comment);
// distinct from useListTransforms, which includes unpublished drafts for the general browse/select/edit/delete sidebar.
export const usePublishedTransforms = () => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  return useQuery({
    queryKey: [...QUERY_KEYS.transforms.published(), activeProjectId ?? 0],
    queryFn: () => apiGetPublishedTransformSummaries(),
    enabled: Boolean(user && activeProjectId),
  });
};

// Batched definition fetch for the composite canvas — resolves every
// distinct leaf transform_id referenced by the in-progress graph in one
// call, so per-node port/name lookups (rendering, connection validation,
// exposed-port derivation) can all read from useTransformStore's cache
// instead of each node re-fetching individually.
export const useResolveTransformDefinitions = (transformIds: number[]) => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  const sortedIds = [...new Set(transformIds)].sort((a, b) => a - b);
  const query = useQuery<TransformDefinition[]>({
    queryKey: [...QUERY_KEYS.transforms.resolve(sortedIds), activeProjectId ?? 0],
    queryFn: () => apiResolveTransformDefinitions(sortedIds),
    enabled: sortedIds.length > 0 && Boolean(user && activeProjectId),
  });

  useEffect(() => {
    if (query.data) {
      useTransformStore.getState().upsertDefinitions(query.data);
    }
  }, [query.data]);

  return query;
};

// With a `version`, that exact one: cached under its own query key and left
// out of the store, which only holds the latest.
export const useGetTransformDefinition = (
  transform_id: number | null | undefined,
  enabled = true,
  version?: number
) => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  const resolvedTransformId = transform_id ?? -1;
  const query = useQuery<TransformDefinition>({
    queryKey: [...QUERY_KEYS.transforms.byId(resolvedTransformId, version), activeProjectId ?? 0],
    queryFn: () => apiGetTransformDefinition(resolvedTransformId, version),
    enabled: transform_id != null && enabled && Boolean(user && activeProjectId),
  });

  useEffect(() => {
    if (query.data && version == null) {
      useTransformStore.getState().upsertDefinition(query.data);
    }
  }, [query.data, version]);

  return query;
};
