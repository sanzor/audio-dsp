import type { Graph } from "@/editor/domain/Graph/Graph";
import type { NormalizedTrackRegion } from "@/editor/domain/Region/NormalizedTrackRegion";

// Which saved graph applies to which stretch of the track, by reference only;
// graphs are compiled when they are handed to the worklet.
export type RegionGraph = { start: number; end: number; graphId: number };

// Sorted, non-overlapping. Regions of one set shouldn't overlap (decision 0019);
// if they do, the earlier start wins and the later region only gets what is
// left. Ownership is decided over every region, so a region without a graph is
// a dry gap rather than handing its time to another one.
export function regionGraphs(
  regions: Pick<NormalizedTrackRegion, "regionId" | "start" | "end">[],
  graphs: Iterable<Pick<Graph, "id" | "regionId">>,
): RegionGraph[] {
  const graphByRegion = new Map<number, number>();
  for (const graph of graphs) graphByRegion.set(graph.regionId, graph.id);

  const timeline: RegionGraph[] = [];
  let covered = 0;
  for (const region of [...regions].sort((a, b) => a.start - b.start || a.regionId - b.regionId)) {
    const start = Math.max(region.start, covered);
    if (region.end <= start) continue;
    covered = region.end;
    const graphId = graphByRegion.get(region.regionId);
    if (graphId != null) timeline.push({ start, end: region.end, graphId });
  }
  return timeline;
}
