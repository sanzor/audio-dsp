// /src/Stores/useRegionSetStore.ts

import type { Graph } from '@/editor/domain/Graph/Graph';
import { create, type StoreApi, type UseBoundStore } from 'zustand';




// ----------------------------------------------------
// 1. Normalized State & Action Definitions
// ----------------------------------------------------

type GraphCache = Map<number, Graph>;
export type GraphContent = Pick<Graph, 'nodes' | 'edges'>;

interface GraphState {
    graphs: GraphCache;
    loading: boolean;
    // Bumped when a saved graph is deliberately replaced, so that an open
    // canvas reloads it even over unsaved edits.
    revisions: ReadonlyMap<number, number>;
    // Content not yet confirmed saved (graphSaver). It lies over whatever the
    // server sends, so `graphs` always shows the newest content handed over.
    unsaved: ReadonlyMap<number, GraphContent>;
}

interface GraphActions {
    // CRUD Operations for the Set itself
    getGraph: (graphId: number) => Graph | undefined;
    setAllGraphs: (graphs: Graph[]) => void;
    addGraph: (graph: Graph) => void;
    removeGraph: (graphId: number) => void;
    updateGraph: (graphId: number, updates: Partial<Graph>) => void;
    markReplaced: (graphId: number) => void;
    setUnsaved: (graphId: number, content: GraphContent) => void;
    dropUnsaved: (graphId: number) => void;
    clear: () => void;
}

type GraphStore = GraphState & GraphActions;

function overlaid(graph: Graph, unsaved: ReadonlyMap<number, GraphContent>): Graph {
    const content = unsaved.get(graph.id);
    return content ? { ...graph, ...content } : graph;
}

// ----------------------------------------------------
// 2. Zustand Store Implementation
// ----------------------------------------------------

export const useGraphStore: UseBoundStore<StoreApi<GraphStore>> = create<GraphStore>((set, get) => ({
    graphs: new Map(),
    loading: true,
    revisions: new Map(),
    unsaved: new Map(),

    // --- CRUD ---

    setAllGraphs: (newGraphs: Graph[]) => {
        const setMap = new Map<number, Graph>();
        newGraphs.forEach(s => setMap.set(s.id, overlaid(s, get().unsaved)));
        set({ graphs: setMap, loading: false });
    },

    getGraph: (graphId: number) => {
        return get().graphs.get(graphId);
    },

    addGraph: (graphToAdd: Graph) => set((state: GraphState) => {
        const newMap = new Map(state.graphs);
        newMap.set(graphToAdd.id, overlaid(graphToAdd, state.unsaved));
        return { graphs: newMap };
    }),

    removeGraph: (graphId: number) => set((state: GraphState) => {
        const newMap = new Map(state.graphs);
        newMap.delete(graphId);
        return { graphs: newMap };
    }),

    updateGraph: (graphId: number, updates: Partial<Graph>) => set((state: GraphState) => {
        const setEntity = state.graphs.get(graphId);
        if (!setEntity) return state;

        const newMap = new Map(state.graphs);
        newMap.set(graphId, overlaid({ ...setEntity, ...updates }, state.unsaved));
        return { graphs: newMap };
    }),

    markReplaced: (graphId: number) => set((state: GraphState) => ({
        revisions: new Map(state.revisions).set(graphId, (state.revisions.get(graphId) ?? 0) + 1),
    })),

    setUnsaved: (graphId: number, content: GraphContent) => set((state: GraphState) => {
        const unsaved = new Map(state.unsaved).set(graphId, content);
        const graph = state.graphs.get(graphId);
        return graph ? { unsaved, graphs: new Map(state.graphs).set(graphId, { ...graph, ...content }) } : { unsaved };
    }),

    dropUnsaved: (graphId: number) => set((state: GraphState) => {
        const unsaved = new Map(state.unsaved);
        unsaved.delete(graphId);
        return { unsaved };
    }),

    // `unsaved` survives: the stores are cleared whenever the dashboard is
    // opened, and the edits must still be there.
    clear: () => set({ graphs: new Map(), loading: true, revisions: new Map() }),
}));
