import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCopyRegion } from '@/editor/api/regions/mutations';
import { useCopyRegionSet } from '@/editor/api/region-sets/mutations';
import { useCopyTrack } from '@/editor/api/tracks/mutations';
import { useGraphStore } from '@/editor/state/GraphStore';
import { useRegionSetStore } from '@/editor/state/RegionSetStore';
import { useTrackStore } from '@/editor/state/TrackStore';
import type { Graph } from '@/editor/domain/Graph/Graph';

const fake = vi.hoisted(() => ({
  saved: [] as number[],
  invalidate: vi.fn(() => Promise.resolve()),
  copy: vi.fn(() => Promise.resolve({})),
}));

// The mutation hooks hand back their options, to be run by hand.
vi.mock('@tanstack/react-query', () => ({
  useMutation: (options: unknown) => options,
  useQueryClient: () => ({ invalidateQueries: fake.invalidate }),
}));
vi.mock('@/editor/api/regions/RegionsService', () => ({ apiCopyRegion: fake.copy }));
vi.mock('@/editor/api/region-sets/RegionSetsService', () => ({ apiCopyRegionSet: fake.copy }));
vi.mock('@/editor/api/tracks/TracksService', () => ({ apiCopyTrack: fake.copy }));
vi.mock('@/editor/api/graphs/graphAutosave', () => ({
  graphSaver: {},
  graphIdsOfRegions: (regionIds: number[]) =>
    [...useGraphStore.getState().graphs.values()].filter((g) => regionIds.includes(g.regionId)).map((g) => g.id),
  saveBeforeCopy: async (graphIds: number[]) => {
    fake.saved = graphIds;
  },
}));

interface Options {
  mutationFn: (params: unknown) => Promise<unknown>;
  onSuccess: (data: unknown) => Promise<void>;
}

// Track 1 has two region sets; their regions 11, 12 and 21 have graphs, and so
// does region 99 of another track.
beforeEach(() => {
  vi.clearAllMocks();
  fake.saved = [];
  useTrackStore.setState({ tracks: new Map([[1, { trackId: 1, region_sets_ids: [10, 20] }]]) } as never);
  useRegionSetStore.setState({
    regionSets: new Map([[10, { id: 10, region_ids: [11, 12] }], [20, { id: 20, region_ids: [21] }]]),
  } as never);
  useGraphStore.getState().setAllGraphs(
    [11, 12, 21, 99].map((regionId) => ({ id: regionId + 100, regionId, nodes: [], edges: [] }) as unknown as Graph),
  );
});

describe.each([
  ['region', useCopyRegion, { sourceRegionId: 21 }, [121]],
  ['region set', useCopyRegionSet, { regionSetId: 10 }, [111, 112]],
  ['track', useCopyTrack, { track_id: 1 }, [111, 112, 121]],
] as const)('copying a %s', (_name, useCopy, params, graphIds) => {
  it('saves every graph inside it first, then reads the workspace again', async () => {
    const options = (useCopy as unknown as () => Options)();

    await options.mutationFn(params);
    expect(fake.saved).toEqual(graphIds);
    expect(fake.copy).toHaveBeenCalledWith(params);

    await options.onSuccess({});
    expect(fake.invalidate).toHaveBeenCalledWith({ queryKey: ['workspace'] });
  });
});
