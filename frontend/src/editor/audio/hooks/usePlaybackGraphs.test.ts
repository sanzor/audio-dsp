import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePlaybackGraphs } from "./usePlaybackGraphs";

/* eslint-disable react-hooks/rules-of-hooks -- run against the stand-in below, not in React */
const react = vi.hoisted(() => ({ slots: [] as unknown[][], cursor: 0 }));
vi.mock("react", () => ({
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: () => void, deps: unknown[]) => {
    const i = react.cursor++;
    const previous = react.slots[i];
    react.slots[i] = deps;
    if (!previous || deps.some((dep, d) => !Object.is(dep, previous[d]))) effect();
  },
}));

const state = vi.hoisted(() => {
  const selector = <T>(value: T) => (pick: (v: T) => unknown) => pick(value);
  const worklet = { loadRegionGraphsToWorklet: vi.fn(), clearGraph: vi.fn() };
  const ui = { activeSelection: { regionId: null, trackId: 1, regionSetId: 1 } };
  const regions = { regions: new Map([[1, { regionId: 1, regionSetId: 1, start: 0, end: 1 }]]) };
  const graphs = { graphs: new Map<number, unknown>() };
  return { selector, worklet, ui, regions, graphs };
});
vi.mock("@/editor/state/UIStore", () => ({ useUIStore: state.selector(state.ui) }));
vi.mock("@/editor/state/TrackStore", () => ({ useTrackStore: state.selector({ tracks: new Map() }) }));
vi.mock("@/editor/state/RegionStore", () => ({ useRegionStore: state.selector(state.regions) }));
vi.mock("@/editor/state/GraphStore", () => ({ useGraphStore: (pick: (v: unknown) => unknown) => pick(state.graphs) }));
vi.mock("@/editor/state/WorkletStore", () => ({
  useWorkletStore: state.selector({ workletController: state.worklet, workletConnected: true }),
}));
vi.mock("@/editor/state/AudioEffectsStore", () => ({ useAudioEffectsStore: { getState: () => ({}) } }));
vi.mock("@/shared/catalog/WasmBinaryStore", () => ({ useWasmBinaryStore: state.selector({ binaries: new Map() }) }));
vi.mock("@/editor/api/graphs/useActiveGraphId", () => ({ useActiveGraphId: () => undefined }));
vi.mock("@/editor/audio/hooks/useTransformDependencies", () => ({
  useTransformDependencies: () => ({ missingDefinitionIds: [], primitiveIds: [] }),
}));

const render = (params: Record<string, number>) => {
  state.graphs.graphs = new Map([[1, {
    id: 1, regionId: 1, edges: [], nodes: [{ id: 5, nodeType: "default", transformId: 7, params }],
  }]]);
  react.cursor = 0;
  usePlaybackGraphs();
};

describe("usePlaybackGraphs with a region set selected", () => {
  beforeEach(() => {
    // The first effect (clear on switch) needs the store stubbed out.
    react.slots = [[null, undefined, state.worklet]];
    state.worklet.loadRegionGraphsToWorklet.mockClear();
  });

  it("does not reload when a save comes back with its params reordered", () => {
    render({ drive: 1, mix: 2 });
    render({ mix: 2, drive: 1 });
    expect(state.worklet.loadRegionGraphsToWorklet).toHaveBeenCalledTimes(1);

    render({ mix: 3, drive: 1 });
    expect(state.worklet.loadRegionGraphsToWorklet).toHaveBeenCalledTimes(2);
  });
});
