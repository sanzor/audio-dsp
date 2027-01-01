// hooks/useGraphController.ts

import { useUIStore } from "@/editor/state/UIStore";
import { useDeleteGraph, useEditGraph } from "@/editor/api/graphs/mutations";
import { useGraphStore } from "@/editor/state/GraphStore";
import { graphSaver, saveContent, showSaveNotice, useSaveNoticeStore } from "@/editor/api/graphs/graphAutosave";
import { useProjectStore } from "@/shared/auth/stores/projectStore";

export function useGraphController() {
  // Zustand selectors
  const copyToClipboard = useUIStore(state => state.copyToClipboard);
  const closeModal = useUIStore(state => state.closeModal);
  const openModal = useUIStore(state => state.openModal);
  const closeContextMenu = useUIStore(state => state.closeContextMenu);

  // Data and mutations
  const graphMap = useGraphStore(x => x.graphs);
  const deleteGraphMutation = useDeleteGraph();
  const renameGraphMutation = useEditGraph();

  return {
    // ============================================
    // DETAILS GRAPH
    // ============================================
    handleDetailsGraph: (graphId: number) => {
      const graph = graphMap.get(graphId);
      if (!graph) {
        console.error('Graph not found:', { graphId });
        return;
      }
      openModal({ type: 'detailsGraph', graphId });
      closeContextMenu();
    },

    // ============================================
    // RENAME GRAPH
    // ============================================
    handleRenameGraph: (graphId: number) => {
      const graph = graphMap.get(graphId);
      if (!graph) {
        console.error('Graph not found:', { graphId });
        return;
      }
      openModal({ type: 'renameGraph', graphId });
      closeContextMenu();
    },

    handleSubmitRenameGraph: async (graphId: number, newName: string) => {
      try {
        await renameGraphMutation.mutateAsync({ id: graphId, name: newName });
        closeModal();
      } catch (error) {
        console.error('Failed to rename graph:', error);
        throw error;
      }
    },

    // ============================================
    // DELETE GRAPH
    // ============================================
    handleDeleteGraph: async (graphId: number) => {
      try {
        await deleteGraphMutation.mutateAsync({ graph_id: graphId });
        closeContextMenu();
      } catch (error) {
        console.error('Failed to delete graph:', error);
        closeContextMenu();
        throw error;
      }
    },

    // ============================================
    // COPY GRAPH
    // ============================================
    handleCopyGraph: (graphId: number) => {
      const graph = graphMap.get(graphId);
      if (!graph) {
        console.error('Graph not found:', { graphId });
        return;
      }
      copyToClipboard({ type: 'graph', graphId });
      closeContextMenu();
    },

    // ============================================
    // SAVE GRAPH STATE
    // ============================================
    // Save now. The canvas has already given the saver its content.
    handleSaveGraph: (graphId: number) => graphSaver.save(graphId, { refetch: true }),

    handleUpdateNodeParams: (nodeId: number, params: Record<string, number>) => {
      for (const graph of graphMap.values()) {
        const nodeIndex = graph.nodes.findIndex((node) => node.id === nodeId);
        if (nodeIndex === -1) continue;

        const nextNodes = [...graph.nodes];
        nextNodes[nodeIndex] = {
          ...nextNodes[nodeIndex],
          params,
        };

        useGraphStore.getState().updateGraph(graph.id, {
          nodes: nextNodes,
          updatedAt: new Date(),
        });
        return;
      }

      console.error('Node not found:', { nodeId });
    },

    // ============================================
    // CLEAR GRAPH NODES
    // ============================================
    handleClearGraphNodes: (graphId: number) => {
      if (!graphMap.get(graphId)) return;
      openModal({ type: 'clearGraphNodes', graphId });
    },

    handleConfirmClearGraphNodes: async (graphId: number) => {
      const graph = graphMap.get(graphId);
      const workspaceId = useProjectStore.getState().activeProject?.project_id;
      if (!graph || workspaceId == null) return;
      // Input and Output stay where they are now, saved or not.
      const pending = graphSaver.pendingState(graphId);
      const current: typeof graph.nodes = pending ? JSON.parse(pending).nodes : graph.nodes;
      const structuralNodes = current.filter(
        (n) => n.nodeType === "source" || n.nodeType === "sink"
      );
      const repr = {
        schemaVersion: 1,
        nodes: structuralNodes.map((n) => ({
          id: n.id,
          nodeType: n.nodeType,
          transformId: null,
          position: n.position,
          params: {},
        })),
        edges: [],
      };
      // The canvas must take this even over unsaved edits.
      useSaveNoticeStore.setState({ message: null });
      try {
        await graphSaver.replace(graphId, saveContent(graphId, repr), workspaceId);
        closeModal();
      } catch (error) {
        showSaveNotice("The graph was not cleared", error);
      }
    },
  };
}
