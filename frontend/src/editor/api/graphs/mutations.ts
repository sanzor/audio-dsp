import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  apiCopyGraph,
  apiCreateGraph,
  apiRemoveGraph,
  apiUpdateGraph,
  type CopyGraphParams,
  type CopyGraphResult,
  type CreateGraphParams,
  type CreateGraphResult,
  type EditGraphParams,
  type EditGraphResult,
  type RemoveGraphParams,
} from "@/editor/api/graphs/GraphService";
import { useGraphStore } from "@/editor/state/GraphStore";
import { useRegionStore } from "@/editor/state/RegionStore";
import { graphIdsOfRegions, graphSaver, saveBeforeCopy } from "@/editor/api/graphs/graphAutosave";
import type { Suspension } from "@/editor/api/graphs/graphSaver";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import type { Graph } from "@/editor/domain/Graph/Graph";

// ─── Cascade helpers ─────────────────────────────────────────────────────────

export const cascadeDeleteGraph = (graphId: number): void => {
  useGraphStore.getState().removeGraph(graphId);
};

// ─── Mutations ───────────────────────────────────────────────────────────────

export const useCreateGraph = () => {
  const addGraph = useGraphStore.getState().addGraph;
  const setGraph = useRegionStore.getState().setGraph;

  return useMutation<CreateGraphResult, Error, CreateGraphParams>({
    mutationFn: (params) => apiCreateGraph(params),
    onSuccess: (data) => {
      addGraph(data.graph);
      setGraph(data.graph.regionId, data.graph.id);
    },
    onError: (error) => {
      console.error('Failed to create graph:', error);
    },
  });
};

export const useCopyGraph = () => {
  const queryClient = useQueryClient();
  const addGraph = useGraphStore.getState().addGraph;
  const setGraph = useRegionStore.getState().setGraph;

  return useMutation<CopyGraphResult, Error, CopyGraphParams>({
    mutationFn: async (params) => {
      // The source, and the graph the destination region already has.
      await saveBeforeCopy([params.sourceGraphId, ...graphIdsOfRegions([params.destinationRegionId])]);
      return apiCopyGraph(params);
    },
    onSuccess: (data) => {
      addGraph(data.graph);
      setGraph(data.graph.regionId, data.graph.id);
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.graphs.byId(data.graph.id) });
    },
    onError: (error) => {
      console.error('Failed to copy graph:', error);
    },
  });
};

export const useDeleteGraph = () => {
  const getGraph = useGraphStore.getState().getGraph;
  const removeGraph = useGraphStore.getState().removeGraph;
  const updateRegion = useRegionStore.getState().updateRegion;

  return useMutation<void, Error, RemoveGraphParams, { previousGraph?: Graph; pending: Suspension }>({
    mutationFn: (params) => apiRemoveGraph(params),
    onMutate: (params) => {
      const pending = graphSaver.suspend([params.graph_id]);
      const previousGraph = getGraph(params.graph_id);
      if (previousGraph) {
        removeGraph(previousGraph.id);
        updateRegion(previousGraph.regionId, { graphId: null });
      }
      return { previousGraph, pending };
    },
    onSuccess: (_data, _params, ctx) => ctx.pending.discard(),
    onError: (_error, _params, ctx) => {
      if (ctx?.previousGraph) {
        useGraphStore.getState().addGraph(ctx.previousGraph);
        useRegionStore.getState().updateRegion(ctx.previousGraph.regionId, { graphId: ctx.previousGraph.id });
      }
      ctx?.pending.resume();
    },
  });
};

export const useEditGraph = () => {
  const editGraph = useGraphStore.getState().updateGraph;

  return useMutation<EditGraphResult, Error, EditGraphParams>({
    mutationFn: (params) => apiUpdateGraph(params),
    onSuccess: (data) => {
      editGraph(data.graph.id, data.graph);
    },
    onError: (error) => {
      console.error('Failed to edit graph:', error);
    },
  });
};

export const useGraphMutations = () => ({
  create: useCreateGraph(),
  copy: useCopyGraph(),
  edit: useEditGraph(),
  remove: useDeleteGraph(),
});
