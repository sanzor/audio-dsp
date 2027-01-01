import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTrackStore } from '@/editor/state/TrackStore';
import { useRegionSetStore } from '@/editor/state/RegionSetStore';
import {
  apiAddTrack as apiCreateTrack,
  apiCopyTrack,
  apiRemoveTrack,
  apiUpdateTrack,
  type CreateTrackParams,
  type CreateTrackResult,
  type CopyTrackParams,
  type CopyTrackResult,
  type RemoveTrackParams,
  type RemoveTrackResult,
} from '@/editor/api/tracks/TracksService';
import { graphIdsOfRegions, graphSaver, saveBeforeCopy } from '@/editor/api/graphs/graphAutosave';
import type { Suspension } from '@/editor/api/graphs/graphSaver';
import { normalizeRegionSetWithCascade, cascadeDeleteRegionSet } from '@/editor/api/region-sets/mutations';
import { QUERY_KEYS } from '@/shared/api/queryKeys';
import type { NormalizedTrackMeta } from '@/editor/domain/Track/NormalizedTrackMeta';
import type { TrackMeta } from '@/editor/domain/Track/TrackMeta';

// ─── Normalize / cascade helpers ────────────────────────────────────────────

export const normalizeTrackWithCascade = (trackApi: TrackMeta): NormalizedTrackMeta => {
  const addRegionSet = useRegionSetStore.getState().addRegionSet;
  const regionSetsIds: number[] = [];

  for (const regionSet of trackApi.regionSets) {
    const normalized = normalizeRegionSetWithCascade(regionSet);
    addRegionSet(normalized);
    regionSetsIds.push(regionSet.id);
  }

  const { regionSets, ...rest } = trackApi;
  void regionSets;
  return { ...rest, region_sets_ids: regionSetsIds };
};

export const cascadeDeleteTrack = (trackId: number): void => {
  const { getTrack, removeTrack } = useTrackStore.getState();
  const track = getTrack(trackId);
  if (!track) return;

  for (const regionSetId of track.region_sets_ids) {
    cascadeDeleteRegionSet(regionSetId);
  }
  removeTrack(trackId);
};

const graphIdsOfTrack = (trackId: number) => {
  const { getRegionSet } = useRegionSetStore.getState();
  const setIds = useTrackStore.getState().getTrack(trackId)?.region_sets_ids ?? [];
  return graphIdsOfRegions(setIds.flatMap((id) => getRegionSet(id)?.region_ids ?? []));
};

// ─── Mutations ───────────────────────────────────────────────────────────────

export const useCreateTrack = () => {
  const queryClient = useQueryClient();
  const addTrack = useTrackStore.getState().addTrack;

  return useMutation<CreateTrackResult, Error, CreateTrackParams>({
    mutationFn: (params) => apiCreateTrack(params),
    onSuccess: (data) => {
      addTrack({ trackId: data.track_id, trackInfo: data.track_info, region_sets_ids: [] });
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tracks.byId(data.track_id) });
    },
    onError: (error) => {
      console.error('Failed to create track:', error);
    },
  });
};

export const useCopyTrack = () => {
  const queryClient = useQueryClient();
  const addTrack = useTrackStore.getState().addTrack;

  return useMutation<CopyTrackResult, Error, CopyTrackParams>({
    mutationFn: async (params) => {
      await saveBeforeCopy(graphIdsOfTrack(params.track_id));
      return apiCopyTrack(params);
    },
    onSuccess: (data) => {
      const normalized = normalizeTrackWithCascade(data.track);
      addTrack(normalized);
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tracks.all() });
      queryClient.setQueryData(QUERY_KEYS.tracks.byId(normalized.trackId), normalized);
    },
    onError: (error) => {
      console.error('Failed to copy track:', error);
    },
  });
};

export const useDeleteTrack = () => {
  const queryClient = useQueryClient();
  const getTrack = useTrackStore.getState().getTrack;

  return useMutation<RemoveTrackResult, Error, RemoveTrackParams, { previousTrack?: NormalizedTrackMeta; pending: Suspension }>({
    mutationFn: (params) => apiRemoveTrack(params),
    onMutate: async (params) => {
      // Before the await: a timer must not fire during it.
      const pending = graphSaver.suspend(graphIdsOfTrack(params.trackId));
      await queryClient.cancelQueries({ queryKey: QUERY_KEYS.tracks.byId(params.trackId) });
      const previousTrack = getTrack(params.trackId);
      if (previousTrack) cascadeDeleteTrack(params.trackId);
      return { previousTrack, pending };
    },
    onSuccess: (_data, params, ctx) => {
      ctx.pending.discard();
      if (ctx?.previousTrack) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tracks.all() });
      }
      queryClient.removeQueries({ queryKey: QUERY_KEYS.tracks.byId(params.trackId) });
    },
    onError: (_error, params, ctx) => {
      console.error('Failed to delete track');
      ctx?.pending.resume();
      if (ctx?.previousTrack) {
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tracks.byId(params.trackId) });
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tracks.all() });
      }
    },
  });
};

export const useRenameTrack = () => {
  const queryClient = useQueryClient();
  const updateTrack = useTrackStore.getState().updateTrack;
  const getTrack = useTrackStore.getState().getTrack;

  return useMutation<void, Error, { trackId: number; newName: string }, { previousTrack?: NormalizedTrackMeta }>({
    mutationFn: async ({ trackId, newName }) => {
      await apiUpdateTrack({ track_id: trackId, track_name: newName });
    },
    onMutate: ({ trackId, newName }) => {
      const previousTrack = getTrack(trackId);
      if (previousTrack) {
        updateTrack(trackId, { trackInfo: { ...previousTrack.trackInfo, name: newName } });
      }
      return { previousTrack };
    },
    onError: (_error, { trackId }, ctx) => {
      if (ctx?.previousTrack) updateTrack(trackId, ctx.previousTrack);
    },
    onSettled: (_data, _error, { trackId }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.tracks.byId(trackId) });
    },
  });
};

export const useTrackMutations = () => ({
  create: useCreateTrack(),
  copy: useCopyTrack(),
  remove: useDeleteTrack(),
  rename: useRenameTrack(),
});
