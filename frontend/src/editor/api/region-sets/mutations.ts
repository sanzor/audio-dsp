import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRegionSetStore } from '@/editor/state/RegionSetStore';
import { useRegionStore } from '@/editor/state/RegionStore';
import { useTrackStore } from '@/editor/state/TrackStore';
import {
  apiCopyRegionSet,
  apiCreateRegionSet,
  apiRemoveRegionSet,
  apiUpdateRegionSet,
  type CopyRegionSetParams,
  type CreateRegionSetParams,
  type CreateRegionSetResult,
  type RemoveRegionSetParams,
} from '@/editor/api/region-sets/RegionSetsService';
import { graphIdsOfRegions, graphSaver, saveBeforeCopy } from '@/editor/api/graphs/graphAutosave';
import type { Suspension } from '@/editor/api/graphs/graphSaver';
import { normalizeRegionWithCascade, cascadeDeleteRegion } from '@/editor/api/regions/mutations';
import { QUERY_KEYS } from '@/shared/api/queryKeys';
import type { NormalizedTrackRegionSet } from '@/editor/domain/RegionSet/NormalizedTrackRegionSet';
import type { NormalizedTrackRegion } from '@/editor/domain/Region/NormalizedTrackRegion';
import type { TrackRegionSet } from '@/editor/domain/RegionSet/TrackRegionSet';

// ─── Normalize / cascade helpers ────────────────────────────────────────────

type RegionSetCacheShape = Omit<TrackRegionSet, 'regions'> & {
  regions?: TrackRegionSet['regions'];
  region_ids?: number[];
};

type RegionSetsAllCache = {
  track_region_sets_map: Record<number, RegionSetCacheShape[]>;
};

export const normalizeRegionSetWithCascade = (regionSetApi: RegionSetCacheShape): NormalizedTrackRegionSet => {
  const { replaceRegionsBySetId } = useRegionStore.getState();
  const existingRegionSet = useRegionSetStore.getState().getRegionSet(regionSetApi.id);
  const hasRegionsPayload = Array.isArray(regionSetApi.regions);
  const regionIds = hasRegionsPayload
    ? []
    : [...(existingRegionSet?.region_ids ?? regionSetApi.region_ids ?? [])];

  if (hasRegionsPayload) {
    const normalizedRegions = (regionSetApi.regions ?? []).map(normalizeRegionWithCascade);
    replaceRegionsBySetId(regionSetApi.id, normalizedRegions);
    regionIds.push(...normalizedRegions.map((region) => region.regionId));
  }

  const { regions, ...rest } = regionSetApi;
  void regions;
  return { ...rest, region_ids: regionIds };
};

const upsertRegionSetInTrackList = (
  regionSets: RegionSetCacheShape[] | undefined,
  regionSet: NormalizedTrackRegionSet
): RegionSetCacheShape[] => {
  if (!regionSets) return [regionSet];

  const hasExisting = regionSets.some((entry) => entry.id === regionSet.id);
  if (hasExisting) {
    return regionSets.map((entry) => (entry.id === regionSet.id ? regionSet : entry));
  }

  return [...regionSets, regionSet];
};

const writeRegionSetCaches = (
  queryClient: ReturnType<typeof useQueryClient>,
  regionSet: NormalizedTrackRegionSet
) => {
  queryClient.setQueryData(QUERY_KEYS.regionSets.byId(regionSet.id), regionSet);
  queryClient.setQueryData<RegionSetCacheShape[]>(
    QUERY_KEYS.regionSets.byTrack(regionSet.trackId),
    (current) => upsertRegionSetInTrackList(current, regionSet)
  );
  queryClient.setQueryData<RegionSetsAllCache>(QUERY_KEYS.regionSets.all(), (current) => {
    if (!current) {
      return { track_region_sets_map: { [regionSet.trackId]: [regionSet] } };
    }

    return {
      ...current,
      track_region_sets_map: {
        ...current.track_region_sets_map,
        [regionSet.trackId]: upsertRegionSetInTrackList(
          current.track_region_sets_map[regionSet.trackId],
          regionSet
        ),
      },
    };
  });
};

const removeRegionSetFromCaches = (
  queryClient: ReturnType<typeof useQueryClient>,
  trackId: number,
  regionSetId: number
) => {
  queryClient.removeQueries({ queryKey: QUERY_KEYS.regionSets.byId(regionSetId) });
  queryClient.setQueryData<RegionSetCacheShape[]>(
    QUERY_KEYS.regionSets.byTrack(trackId),
    (current) => current?.filter((entry) => entry.id !== regionSetId) ?? []
  );
  queryClient.setQueryData<RegionSetsAllCache>(QUERY_KEYS.regionSets.all(), (current) => {
    if (!current) return current;

    const nextTrackRegionSets = current.track_region_sets_map[trackId]?.filter(
      (entry) => entry.id !== regionSetId
    ) ?? [];

    return {
      ...current,
      track_region_sets_map: {
        ...current.track_region_sets_map,
        [trackId]: nextTrackRegionSets,
      },
    };
  });
};

export const cascadeDeleteRegionSet = (setId: number): void => {
  const { getRegionSet, removeRegionSet } = useRegionSetStore.getState();
  const { detachRegionSet } = useTrackStore.getState();

  const regionSet = getRegionSet(setId);
  if (!regionSet) return;

  for (const regionId of regionSet.region_ids) {
    cascadeDeleteRegion(regionId);
  }

  detachRegionSet(regionSet.trackId, setId);
  removeRegionSet(setId);
};

const graphIdsOfRegionSet = (setId: number) =>
  graphIdsOfRegions(useRegionSetStore.getState().getRegionSet(setId)?.region_ids ?? []);

// ─── Mutations ───────────────────────────────────────────────────────────────

export const useCreateRegionSet = () => {
  const queryClient = useQueryClient();
  const addRegionSet = useRegionSetStore.getState().addRegionSet;
  const attachRegionSet = useTrackStore.getState().attachRegionSet;

  return useMutation<CreateRegionSetResult, Error, CreateRegionSetParams>({
    mutationFn: (params) => apiCreateRegionSet(params),
    onSuccess: (data) => {
      const normalized = normalizeRegionSetWithCascade(data);
      addRegionSet(normalized);
      attachRegionSet(normalized.trackId, normalized.id);
      writeRegionSetCaches(queryClient, normalized);
    },
    onError: (error) => {
      console.error('Failed to create region set:', error);
    },
  });
};

export const useCopyRegionSet = () => {
  const queryClient = useQueryClient();
  const addRegionSet = useRegionSetStore.getState().addRegionSet;
  const attachRegionSet = useTrackStore.getState().attachRegionSet;

  return useMutation<CreateRegionSetResult, Error, CopyRegionSetParams>({
    mutationFn: async (params) => {
      await saveBeforeCopy(graphIdsOfRegionSet(params.regionSetId));
      return apiCopyRegionSet(params);
    },
    onSuccess: (data) => {
      const normalized = normalizeRegionSetWithCascade(data);
      addRegionSet(normalized);
      attachRegionSet(normalized.trackId, normalized.id);
      writeRegionSetCaches(queryClient, normalized);
    },
    onError: (error) => {
      console.error('Failed to copy region set:', error);
    },
  });
};

export const useDeleteRegionSet = () => {
  const queryClient = useQueryClient();
  const getRegionSet = useRegionSetStore.getState().getRegionSet;
  const getRegion = useRegionStore.getState().getRegion;

  return useMutation<
    void,
    Error,
    RemoveRegionSetParams,
    { previousSet?: NormalizedTrackRegionSet; previousRegions: NormalizedTrackRegion[]; pending: Suspension }
  >({
    mutationFn: (params) => apiRemoveRegionSet(params),
    onMutate: async (params) => {
      // Before the await: a timer must not fire during it.
      const pending = graphSaver.suspend(graphIdsOfRegionSet(params.regionSetId));
      await queryClient.cancelQueries({ queryKey: QUERY_KEYS.regionSets.byId(params.regionSetId) });
      const previousSet = getRegionSet(params.regionSetId);
      const previousRegions = previousSet
        ? previousSet.region_ids.map((id) => getRegion(id)).filter((r): r is NormalizedTrackRegion => Boolean(r))
        : [];
      if (previousSet) cascadeDeleteRegionSet(params.regionSetId);
      return { previousSet, previousRegions, pending };
    },
    onSuccess: (_data, params, ctx) => {
      ctx.pending.discard();
      if (ctx?.previousSet) {
        removeRegionSetFromCaches(queryClient, ctx.previousSet.trackId, params.regionSetId);
      }
    },
    onError: (_error, params, ctx) => {
      console.error('Failed to delete region set');
      if (ctx?.previousSet) {
        const { addRegionSet } = useRegionSetStore.getState();
        const { addRegion } = useRegionStore.getState();
        const { attachRegionSet } = useTrackStore.getState();
        addRegionSet(ctx.previousSet);
        attachRegionSet(ctx.previousSet.trackId, ctx.previousSet.id);
        ctx.previousRegions.forEach((r) => addRegion(r));
      }
      ctx?.pending.resume();
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.regionSets.byId(params.regionSetId) });
      if (ctx?.previousSet) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.regionSets.byTrack(ctx.previousSet.trackId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.regionSets.all() });
      }
    },
  });
};

export const useRenameRegionSet = () => {
  const queryClient = useQueryClient();
  const updateRegionSet = useRegionSetStore.getState().updateRegionSet;

  return useMutation<void, Error, { setId: number; newName: string }>({
    mutationFn: async ({ setId, newName }) => {
      const regionSet = useRegionSetStore.getState().getRegionSet(setId);
      if (!regionSet) throw new Error('Region set not found');
      await apiUpdateRegionSet({ region_set_id: setId, trackId: regionSet.trackId, name: newName });
    },
    onMutate: ({ setId, newName }) => {
      updateRegionSet(setId, { name: newName });
    },
    onSuccess: (_, { setId }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.regionSets.byId(setId) });
    },
  });
};

export const useRegionSetMutations = () => ({
  create: useCreateRegionSet(),
  copy: useCopyRegionSet(),
  remove: useDeleteRegionSet(),
  rename: useRenameRegionSet(),
});
