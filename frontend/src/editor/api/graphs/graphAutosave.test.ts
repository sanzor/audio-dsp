import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySavedGraph, graphSaver, isPermanentSaveError, reprContent, saveContent, useGraphSaveCache,
  useSaveNoticeStore,
} from "./graphAutosave";
import { useCopyGraph, useDeleteGraph } from "./mutations";
import { useCopyRegion, useDeleteRegion } from "@/editor/api/regions/mutations";
import { useCopyRegionSet, useDeleteRegionSet } from "@/editor/api/region-sets/mutations";
import { useCopyTrack, useDeleteTrack } from "@/editor/api/tracks/mutations";
import { useGraphStore } from "@/editor/state/GraphStore";
import { useRegionStore } from "@/editor/state/RegionStore";
import { useRegionSetStore } from "@/editor/state/RegionSetStore";
import { useTrackStore } from "@/editor/state/TrackStore";
import { HttpError } from "@/shared/api/http";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import { useAuthStore, type AuthUser } from "@/shared/auth/stores/authStore";
import { useProjectStore } from "@/shared/auth/stores/projectStore";
import type { Graph } from "@/editor/domain/Graph/Graph";

const query = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useMutation: (options: unknown) => options,
  useQueryClient: () => query.client,
}));
// Only useGraphSaveCache's effect is run.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => effect(),
}));

// The mocked useMutation hands back the options; this is what React Query does with them.
interface Options {
  mutationFn: (params: object) => Promise<unknown>;
  onMutate?: (params: object) => unknown;
  onError?: (error: unknown, params: object, context: unknown) => void;
}
const run = async (hook: () => unknown, params: object) => {
  const options = hook() as Options;
  const context = await options.onMutate?.(params);
  try {
    await options.mutationFn(params);
  } catch (error) {
    options.onError?.(error, params, context);
  }
};

interface Request { method: string; path: string; body?: { graphId?: number; state?: string } }

let requests: Request[];
let respond: (request: Request) => Response | Promise<Response>;

const repr = (x: number, gain = 1) => ({
  schemaVersion: 1,
  nodes: [{ id: -1, nodeType: "default", transformId: 7, position: { x, y: 0 }, params: { gain } }],
  edges: [],
});
const graphOf = (id: number, x: number): Graph => ({
  id, regionId: id, name: `g${id}`, createdAt: new Date(0), updatedAt: new Date(0),
  ...reprContent(id, JSON.stringify(repr(x))),
});
const xOf = (id = 1) => useGraphStore.getState().graphs.get(id)!.nodes[0].position.x;

// What the server answers to save-state: the sent graph.
const saved = (request: Request) =>
  new Response(JSON.stringify({
    graph: { id: request.body!.graphId, region_id: request.body!.graphId, name: "g", repr: JSON.parse(request.body!.state!) },
  }));

const open = (graphId: number) =>
  graphSaver.change(graphId, saveContent(graphId, repr(0)), {
    workspaceId: 10, savedKey: saveContent(graphId, repr(0)).key, dragging: false,
  });
const edit = (graphId: number, x: number) =>
  graphSaver.change(graphId, saveContent(graphId, repr(x)), {
    workspaceId: 10, savedKey: saveContent(graphId, repr(0)).key, dragging: false,
  });
const saves = () => requests.filter((r) => r.path.endsWith("/graphs/save-state"));

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  respond = saved;
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: string }) => {
    const request = {
      method: init.method,
      path: new URL(url).pathname,
      body: init.body ? JSON.parse(init.body) : undefined,
    };
    requests.push(request);
    return respond(request);
  });
  useAuthStore.setState({ user: { id: "u1" } as AuthUser, token: "t1" });
  useProjectStore.setState({ activeProject: { project_id: 10, name: "p", role: "owner" } });
  query.client = new QueryClient();
  useGraphSaveCache();

  // One track with one set; region n has graph n.
  useTrackStore.getState().setAllTracks([{ trackId: 1, trackInfo: { name: "t", extension: "wav" }, region_sets_ids: [1] }]);
  useRegionSetStore.getState().setAllRegionSets([{ id: 1, trackId: 1, name: "s", region_ids: [1, 2] }]);
  useRegionStore.getState().setAllRegions([1, 2].map((id) => ({
    regionId: id, regionSetId: 1, name: `r${id}`, start: id, end: id + 1, graphId: id,
  })));
  useGraphStore.getState().setAllGraphs([graphOf(1, 0), graphOf(2, 0)]);
  useSaveNoticeStore.setState({ message: null });
});

afterEach(() => {
  graphSaver.reset();
  useGraphStore.getState().clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("graph autosave wiring", () => {
  it("saves to the graph's workspace after a project switch", async () => {
    open(1);
    edit(1, 5);
    useProjectStore.setState({ activeProject: { project_id: 20, name: "q", role: "owner" } });
    await vi.advanceTimersByTimeAsync(1000);

    expect(saves().map((r) => r.path)).toEqual(["/v1/workspaces/10/graphs/save-state"]);
  });

  it("shows left edits through refetches and remounts until they are saved", async () => {
    respond = () => new Response("down", { status: 503 });
    open(1);
    edit(1, 5);
    graphSaver.flush(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(graphSaver.status(1)).toBe("failed");

    useGraphStore.getState().clear();
    useGraphStore.getState().setAllGraphs([graphOf(1, 0)]);
    expect(xOf()).toBe(5);

    respond = saved;
    await vi.advanceTimersByTimeAsync(2000);
    expect(graphSaver.status(1)).toBe("saved");
    useGraphStore.getState().setAllGraphs([graphOf(1, 9)]);
    expect(xOf()).toBe(9);
  });

  it("gives up a request that hangs, and does not count a late answer as saved", async () => {
    let answerLate!: () => void;
    let aborted = false;
    // Ignores the abort the way a stub can and fetch can't, to answer late anyway.
    vi.stubGlobal("fetch", (url: string, init: { method: string; body?: string; signal: AbortSignal }) => {
      const request = { method: init.method, path: new URL(url).pathname, body: JSON.parse(init.body!) };
      requests.push(request);
      if (requests.length > 1) return Promise.resolve(saved(request));
      return new Promise<Response>((resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        });
        answerLate = () => resolve(saved(request));
      });
    });
    open(1);
    edit(1, 5);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(graphSaver.status(1)).toBe("failed");
    expect(graphSaver.failure(1)).toBe("the server did not answer in time");
    answerLate();
    await vi.advanceTimersByTimeAsync(0);
    expect(graphSaver.status(1)).toBe("failed");
    expect(graphSaver.hasUnsaved()).toBe(true);

    await vi.advanceTimersByTimeAsync(2000);
    expect(saves()).toHaveLength(2);
    expect(graphSaver.status(1)).toBe("saved");
  });

  it("says a deleted graph is gone, and lets go of it once a refetch lacks it", async () => {
    respond = () => new Response(null, { status: 404 });
    const invalidate = vi.spyOn(query.client as QueryClient, "invalidateQueries");
    open(1);
    edit(1, 5);
    graphSaver.flush(1);
    await vi.advanceTimersByTimeAsync(600_000);

    expect(saves()).toHaveLength(1);
    expect(graphSaver.failure(1)).toBe("the graph no longer exists");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: QUERY_KEYS.workspace.byProject(10) });

    // Clearing the stores says nothing about what exists.
    useGraphStore.getState().clear();
    expect(graphSaver.hasUnsaved()).toBe(true);

    useGraphStore.getState().setAllGraphs([graphOf(2, 0)]);
    expect(graphSaver.hasUnsaved()).toBe(false);
    expect(graphSaver.hasFailureElsewhere(2)).toBe(false);
    expect(useGraphStore.getState().unsaved.size).toBe(0);
  });

  it("stops at an expired session", async () => {
    respond = () => new Response("", { status: 401 });
    vi.stubGlobal("window", { location: { href: "" } });
    open(1);
    edit(1, 5);
    await vi.advanceTimersByTimeAsync(600_000);

    expect(saves()).toHaveLength(1);
    expect(graphSaver.hasUnsaved()).toBe(false);
    expect(useGraphStore.getState().unsaved.size).toBe(0);
  });

  it("drops edits on logout", async () => {
    open(1);
    edit(1, 5);
    useAuthStore.getState().clearSession();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(saves()).toHaveLength(0);
  });

  it.each([
    [400, true], [403, true], [404, true], [413, true], [408, false], [429, false], [500, false],
  ])("treats status %i as permanent: %s", (status, permanent) => {
    expect(isPermanentSaveError(new HttpError(status, "x"))).toBe(permanent);
  });

  it("marks a replacing save in the same tick as it stores the graph, and no other", () => {
    applySavedGraph({ graph: graphOf(1, 1) }, { workspaceId: 10, replacesCanvas: false, refetch: false });
    expect(useGraphStore.getState().revisions.get(1)).toBeUndefined();

    applySavedGraph({ graph: graphOf(1, 2) }, { workspaceId: 10, replacesCanvas: true, refetch: false });
    expect(useGraphStore.getState().revisions.get(1)).toBe(1);
    expect(xOf()).toBe(2);
  });

  describe("workspace cache", () => {
    const key = QUERY_KEYS.workspace.byProject(10);
    const tracks = () => [{ trackId: 1, regionSets: [{ regions: [{ regionId: 1, graph: graphOf(1, 0) }] }] }];
    const client = () => query.client as QueryClient;
    const cachedX = () => client().getQueryData<ReturnType<typeof tracks>>(key)![0].regionSets[0].regions[0].graph.nodes[0].position.x;

    it("takes an autosaved graph without refetching or notifying", () => {
      client().setQueryData(key, tracks());
      const before = client().getQueryData(key);
      const invalidate = vi.spyOn(client(), "invalidateQueries");

      applySavedGraph({ graph: graphOf(1, 7) }, { workspaceId: 10, replacesCanvas: false, refetch: false });

      expect(cachedX()).toBe(7);
      expect(client().getQueryData(key)).toBe(before);
      expect(invalidate).not.toHaveBeenCalled();
    });

    it("is refetched after the Save button", async () => {
      client().setQueryData(key, tracks());
      const invalidate = vi.spyOn(client(), "invalidateQueries");

      applySavedGraph({ graph: graphOf(1, 7) }, { workspaceId: 10, replacesCanvas: false, refetch: true });
      await vi.advanceTimersByTimeAsync(0);

      expect(invalidate).toHaveBeenCalledWith({ queryKey: key });
    });
  });

  describe.each([
    ["graph", useCopyGraph, { sourceGraphId: 1, destinationRegionId: 2, copyName: "c" }],
    ["region", useCopyRegion, { sourceRegionId: 1, copyName: "c" }],
    ["region set", useCopyRegionSet, { regionSetId: 1, copyName: "c" }],
    ["track", useCopyTrack, { track_id: 1, copy_track_name: "c" }],
  ])("copying a %s", (_name, hook, params) => {
    const copies = () => requests.filter((r) => r.path.includes("copy"));

    it("saves pending edits first", async () => {
      open(1);
      edit(1, 5);
      respond = (request) => (request.path.endsWith("save-state") ? saved(request) : new Response("no", { status: 500 }));

      await run(hook, params);

      expect(requests.map((r) => r.path.split("/").slice(-2).join("/"))[0]).toBe("graphs/save-state");
      expect(copies()).toHaveLength(1);
    });

    it("does not copy old content when that save fails, and says so", async () => {
      open(1);
      edit(1, 5);
      respond = () => new Response("no space", { status: 500 });

      await run(hook, params);

      expect(copies()).toHaveLength(0);
      expect(useSaveNoticeStore.getState().message).toContain("no space");
    });
  });

  describe.each([
    ["graph", useDeleteGraph, { graph_id: 1 }],
    ["region", useDeleteRegion, { regionId: 1 }],
    ["region set", useDeleteRegionSet, { regionSetId: 1 }],
    ["track", useDeleteTrack, { trackId: 1 }],
  ])("deleting a %s", (_name, hook, params) => {
    it("sends no save for its graphs", async () => {
      open(1);
      edit(1, 5);
      const options = hook() as unknown as Options;

      await options.onMutate!(params);
      graphSaver.flush(1);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(saves()).toHaveLength(0);
      expect(graphSaver.hasUnsaved()).toBe(false);
      expect(graphSaver.status(1)).toBeNull();
    });

    it("saves the edits after all when the delete fails", async () => {
      open(1);
      edit(1, 5);
      respond = (request) => (request.method === "DELETE" ? new Response("no", { status: 500 }) : saved(request));

      await run(hook, params);
      await vi.advanceTimersByTimeAsync(0);

      expect(saves()).toHaveLength(1);
    });
  });
});
