import { useEffect, useMemo } from "react"
import { regionGraphs } from "@/editor/audio/regionGraphs"
import { useActiveGraphId } from "@/editor/api/graphs/useActiveGraphId"
import { useTransformDependencies } from "@/editor/audio/hooks/useTransformDependencies"
import { useWasmBinaryStore } from "@/shared/catalog/WasmBinaryStore"
import { useUIStore } from "@/editor/state/UIStore"
import { useTrackStore } from "@/editor/state/TrackStore"
import { useRegionStore } from "@/editor/state/RegionStore"
import { useGraphStore } from "@/editor/state/GraphStore"
import { useWorkletStore } from "@/editor/state/WorkletStore"
import { useAudioEffectsStore } from "@/editor/state/AudioEffectsStore"

// Decides what the worklet holds as the selection changes. It must be mounted
// above the canvas (parent effects run after child effects), independently of
// whether the canvas panel is shown.
//
// Region selected: the canvas compiles and useWorklet sends that one graph.
// No region selected: the graphs of the selected region set (else the track's
// first) play over the track.
export function usePlaybackGraphs(): void {
  const regionId = useUIStore((s) => s.activeSelection.regionId)
  const trackId = useUIStore((s) => s.activeSelection.trackId)
  const selectedSetId = useUIStore((s) => s.activeSelection.regionSetId)
  const firstSetId = useTrackStore((s) => (trackId != null ? s.tracks.get(trackId)?.region_sets_ids[0] : undefined))
  const regionSetId = trackId != null ? (selectedSetId ?? firstSetId ?? null) : null
  const graphId = useActiveGraphId()

  const regions = useRegionStore((s) => s.regions)
  const graphs = useGraphStore((s) => s.graphs)
  const binaries = useWasmBinaryStore((s) => s.binaries)
  const workletController = useWorkletStore((s) => s.workletController)
  const workletConnected = useWorkletStore((s) => s.workletConnected)

  const timeline = useMemo(
    () =>
      regionId == null && regionSetId != null
        ? regionGraphs([...regions.values()].filter((r) => r.regionSetId === regionSetId), graphs.values())
        : [],
    [regionId, regionSetId, regions, graphs],
  )

  const transformIds = useMemo(() => {
    const ids = timeline
      .flatMap(({ graphId }) => graphs.get(graphId)?.nodes.map((node) => node.transformId) ?? [])
      .filter((id): id is number => id != null)
    return [...new Set(ids)]
  }, [timeline, graphs])

  const { missingDefinitionIds, primitiveIds } = useTransformDependencies(transformIds)

  // Stores are re-created by every workspace refetch; reload only on a change
  // the worklet would hear.
  const playbackKey = JSON.stringify([
    timeline.map((entry) => {
      const graph = graphs.get(entry.graphId)
      return [
        entry,
        // Params sorted: a saved graph comes back with its keys reordered.
        graph?.nodes.map(({ id, nodeType, transformId, params }) => [
          id, nodeType, transformId, Object.entries(params ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        ]),
        graph?.edges.map(({ fromNodeId, toNodeId, fromPortId, toPortId }) => [fromNodeId, toNodeId, fromPortId, toPortId]),
      ]
    }),
    missingDefinitionIds,
    primitiveIds.map((id) => [id, binaries.has(id)]),
  ])

  // Switching region or graph must stop the previous graph's effects at once:
  // drop the compiled graph and pass audio through dry until the next load.
  // Must stay above the effect below, which loads on the same commit.
  useEffect(() => {
    useAudioEffectsStore.getState().setCompiledGraph(null)
    useAudioEffectsStore.getState().setRuntimeState("idle", null)
    workletController.clearGraph()
  }, [regionId, graphId, workletController])

  useEffect(() => {
    // A selected region's graph owns the worklet; leave it alone.
    if (regionId != null) return
    workletController.loadRegionGraphsToWorklet(timeline)
    // `timeline` and the stores it is resolved from are covered by playbackKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regionId, playbackKey, workletConnected, workletController])
}
