import { describe, it, expect } from "vitest";
import { regionGraphs } from "./regionGraphs";

const region = (regionId: number, start: number, end: number) => ({ regionId, start, end });
const graph = (regionId: number) => ({ id: regionId * 10, regionId });

describe("regionGraphs", () => {
  it("sorts by start; gaps and regions without a graph are left out", () => {
    expect(
      regionGraphs([region(3, 5, 6), region(2, 3, 4), region(1, 1, 2)], [graph(1), graph(3), graph(99)]),
    ).toEqual([
      { start: 1, end: 2, graphId: 10 },
      { start: 5, end: 6, graphId: 30 },
    ]);
  });

  it("gives an overlap to the earlier start and drops a fully covered region", () => {
    expect(
      regionGraphs([region(3, 2, 6), region(1, 1, 4), region(2, 2, 3)], [graph(1), graph(2), graph(3)]),
    ).toEqual([
      { start: 1, end: 4, graphId: 10 },
      { start: 4, end: 6, graphId: 30 },
    ]);
  });

  it("keeps an earlier region's time dry even when it has no graph", () => {
    expect(regionGraphs([region(1, 0, 4), region(2, 2, 6)], [graph(2)])).toEqual([{ start: 4, end: 6, graphId: 20 }]);
  });
});
