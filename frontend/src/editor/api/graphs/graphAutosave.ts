// The app's GraphSaver: what it sends, what a saved response updates, and the
// browser and session events it reacts to. Editor region graphs only.
import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { apiSaveGraphState } from "@/editor/api/graphs/GraphService";
import type { Graph } from "@/editor/domain/Graph/Graph";
import type { TrackMeta } from "@/editor/domain/Track/TrackMeta";
import { contentKey } from "@/editor/components/canvas/canvasSync";
import { savedGraphToFlow } from "@/editor/audio/pipeline/savedGraphToFlow";
import { useGraphStore, type GraphContent } from "@/editor/state/GraphStore";
import { HttpError } from "@/shared/api/http";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { useProjectStore } from "@/shared/auth/stores/projectStore";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { GraphSaver, type SaveContent, type SavedInfo, type SaveRequest } from "./graphSaver";

interface GraphRepr {
  nodes: { id: number; nodeType: string; transformId: number | null; position: { x: number; y: number }; params: Record<string, number> }[];
  edges: { id: number; fromNodeId: number; toNodeId: number; fromPortId?: number | null; toPortId?: number | null }[];
}

// A repr as the graph store holds it, as the server's answer would be mapped.
export function reprContent(graphId: number, state: string): GraphContent {
  const repr = JSON.parse(state) as GraphRepr;
  return {
    nodes: repr.nodes.map((node) => ({
      ...node,
      graphId,
      nodeType: node.nodeType as GraphContent["nodes"][number]["nodeType"],
      ports: [],
      createdAt: new Date(0),
    })),
    edges: repr.edges.map((edge) => ({
      ...edge,
      graphId,
      fromPortId: edge.fromPortId ?? null,
      toPortId: edge.toPortId ?? null,
      to: "",
    })),
  };
}

export function saveContent(graphId: number, repr: object): SaveContent {
  const state = JSON.stringify(repr);
  const flow = savedGraphToFlow(reprContent(graphId, state), new Map());
  return { state, key: contentKey(flow.nodes, flow.edges, useTransformStore.getState().definitions) };
}

// ─── The workspace query's cache ─────────────────────────────────────────────

let queryClient: QueryClient | null = null;

// An autosave doesn't refetch: the response already updates the graph store.
// The cached workspace must still not bring the old graph back when the
// dashboard is opened again. setQueryData would reset every store from a cache
// that is older than they are, so the graph is replaced in place, unannounced.
function updateWorkspaceCache(graph: Graph, { workspaceId, refetch }: SavedInfo): void {
  const client = queryClient;
  if (!client) return;
  const queryKey = QUERY_KEYS.workspace.byProject(workspaceId);
  const query = client.getQueryCache().find<TrackMeta[]>({ queryKey });
  if (!query) return;
  // A fetch under way may answer with the graph from before the save.
  if (refetch || query.state.fetchStatus === "fetching") {
    void client.cancelQueries({ queryKey }).then(() => client.invalidateQueries({ queryKey }));
    return;
  }
  const regions = query.state.data?.flatMap((track) => track.regionSets).flatMap((set) => set.regions) ?? [];
  for (const region of regions) {
    if (region.graph?.id === graph.id) region.graph = graph;
  }
}

// Mounted with the dashboard. The client outlives it, as pending saves do.
export function useGraphSaveCache(): void {
  const client = useQueryClient();
  useEffect(() => {
    queryClient = client;
  }, [client]);
}

export function applySavedGraph({ graph }: { graph: Graph }, info: SavedInfo): void {
  const store = useGraphStore.getState();
  store.updateGraph(graph.id, graph);
  // In the same tick: a render in between would take it for a change made
  // elsewhere, which forgets the canvas's undo history.
  if (info.replacesCanvas) useGraphStore.getState().markReplaced(graph.id);
  updateWorkspaceCache(graph, info);
}

// ─── The saver ───────────────────────────────────────────────────────────────

export const SAVE_TIMEOUT_MS = 30_000;

const isNotFound = (error: unknown) => error instanceof HttpError && error.status === 404;

function refetchWorkspace(workspaceId: number): void {
  void queryClient?.invalidateQueries({ queryKey: QUERY_KEYS.workspace.byProject(workspaceId) });
}

// A request that never answers would hold up every later save of its graph.
async function sendSave(request: SaveRequest): Promise<{ graph: Graph }> {
  const abort = new AbortController();
  const timer = globalThis.setTimeout(() => abort.abort(), SAVE_TIMEOUT_MS);
  try {
    return await apiSaveGraphState(request, abort.signal);
  } catch (error) {
    // Like a lost connection: whether the server has the content is unknown.
    if (abort.signal.aborted) throw new Error("the server did not answer in time");
    if (!isNotFound(error)) throw error;
    // The refetch shows whether it was deleted elsewhere.
    refetchWorkspace(request.workspaceId);
    throw new HttpError(404, "the graph no longer exists");
  } finally {
    globalThis.clearTimeout(timer);
  }
}

const userId = () => useAuthStore.getState().user?.id ?? null;

// A client error repeats itself; a timeout or a rate limit doesn't.
export const isPermanentSaveError = (error: unknown) =>
  error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;

export const graphSaver = new GraphSaver<{ graph: Graph }>({
  send: sendSave,
  onSaved: applySavedGraph,
  publish: (graphId, state) => useGraphStore.getState().setUnsaved(graphId, reprContent(graphId, state)),
  unpublish: (graphId) => useGraphStore.getState().dropUnsaved(graphId),
  isPermanent: isPermanentSaveError,
  isGone: isNotFound,
  userId,
  now: () => Date.now(),
  setTimer: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimer: (timer) => globalThis.clearTimeout(timer as ReturnType<typeof setTimeout>),
});

// A workspace read anew (`loading` stays true while the stores are only cleared).
useGraphStore.subscribe((state, previous) => {
  const workspaceId = useProjectStore.getState().activeProject?.project_id;
  if (state.loading || state.graphs === previous.graphs || workspaceId == null) return;
  graphSaver.forgetMissing(workspaceId, state.graphs);
});

// Logout and an expired session (http.ts clears the session before it redirects).
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) graphSaver.reset();
});

if (typeof window !== "undefined") {
  window.addEventListener("online", () => graphSaver.retry());
  window.addEventListener("beforeunload", (event) => {
    if (!graphSaver.hasUnsaved()) return;
    event.preventDefault();
    event.returnValue = "";
    // In case the user stays.
    graphSaver.flushAll();
  });
}

// ─── Copy and delete ─────────────────────────────────────────────────────────

// A failed Clear Nodes or copy: the modal that started it is no place to say so.
export const useSaveNoticeStore = create<{ message: string | null }>(() => ({ message: null }));

export const showSaveNotice = (action: string, error: unknown) =>
  useSaveNoticeStore.setState({
    message: `${action}: ${error instanceof Error ? error.message : String(error)}`,
  });

export function graphIdsOfRegions(regionIds: Iterable<number>): number[] {
  const regions = new Set(regionIds);
  return [...useGraphStore.getState().graphs.values()].filter((g) => regions.has(g.regionId)).map((g) => g.id);
}

// A copy is made from what the server holds, so pending edits go first.
export async function saveBeforeCopy(graphIds: number[]): Promise<void> {
  try {
    await Promise.all(graphIds.map((id) => graphSaver.save(id)));
  } catch (error) {
    showSaveNotice("Nothing was copied, because saving your latest changes failed", error);
    throw error;
  }
}
