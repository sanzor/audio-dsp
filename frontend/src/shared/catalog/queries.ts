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
import { useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { useProjectStore } from "@/shared/auth/stores/projectStore";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import type { Node as RFNode } from "reactflow";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

function useTransformBinaries(transformIds: number[]): Map<number, Uint8Array> {
  const binaries = useWasmBinaryStore((s) => s.binaries)

  const missingIds = useMemo(
    () => transformIds.filter((id) => !binaries.has(id)),
    [transformIds, binaries],
  )

  const query = useQuery({
    queryKey: QUERY_KEYS.transforms.wasmBatch(missingIds),
    queryFn: () => apiGetTransformBinaries(missingIds),
    enabled: missingIds.length > 0,
    staleTime: Infinity,
  })

  useEffect(() => {
    if (!query.data) return
    for (const [id, binary] of query.data.entries()) {
      useWasmBinaryStore.getState().setBinary(id, binary)
    }
  }, [query.data])

  return binaries
}

export function useGraphBinaries(nodes: RFNode[]): Map<number, Uint8Array> {
  const transformIds = useMemo(
    () => [...new Set(nodes.flatMap((n) => {
      const id = n.data.transformId as number | null | undefined
      return id != null ? [id] : []
    }))],
    [nodes],
  )
  return useTransformBinaries(transformIds)
}

export function usePreloadBinaries(transformIds: number[]): void {
  useTransformBinaries(transformIds)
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

export const useGetTransformDefinition = (
  transform_id: number | null | undefined,
  enabled = true
) => {
  const user = useAuthStore((state) => state.user);
  const activeProjectId = useProjectStore((state) => state.activeProject?.project_id);
  const resolvedTransformId = transform_id ?? -1;
  const query = useQuery<TransformDefinition>({
    queryKey: [...QUERY_KEYS.transforms.byId(resolvedTransformId), activeProjectId ?? 0],
    queryFn: () => apiGetTransformDefinition(resolvedTransformId),
    enabled: transform_id != null && enabled && Boolean(user && activeProjectId),
  });

  useEffect(() => {
    if (query.data) {
      useTransformStore.getState().upsertDefinition(query.data);
    }
  }, [query.data]);

  return query;
};
