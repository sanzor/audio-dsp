import { useCompositeCanvasStore, type CanvasLeafNode } from "@/creator/state/CompositeCanvasStore";
import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { apiGetPrimitiveDraftBinary } from "@/creator/api/TransformDraftsService";
import { splitBinarySources } from "@/creator/domain/leafDefinitions";
import { useDraftLeafDefinitions, useLeafDefinitions } from "./useLeafDefinitions";
import { apiGetTransformBinaries } from "@/shared/catalog/TransformService";
import { compileCompositePlaybackGraph } from "@/creator/domain/compositePlaybackGraph";
import { compositeParamKey } from "@/creator/domain/primitiveParams";

// ─── Playback: compiles the in-progress graph and runs it through the same
// playback session single-transform playback uses (CreatorPlaybackStore).

export function useCompositePlaybackControls(transformId: number) {
  const editingGraph = useCompositeCanvasStore((s) => s.editingGraph);
  const playbackStatus = useCreatorPlaybackStore((s) => s.status);
  const playbackTransformId = useCreatorPlaybackStore((s) => s.playbackTransformId);
  const startPlayback = useCreatorPlaybackStore((s) => s.play);
  const stopPlayback = useCreatorPlaybackStore((s) => s.stop);
  const definitions = useLeafDefinitions();
  const draftDefs = useDraftLeafDefinitions();

  const isPlayingThis = playbackTransformId === transformId && playbackStatus !== "idle" && playbackStatus !== "error";
  const isLoading = playbackTransformId === transformId && playbackStatus === "loading";

  async function togglePlayback() {
    if (isPlayingThis) {
      stopPlayback();
      return;
    }
    if (!editingGraph || editingGraph.nodes.size === 0) return;

    // Disabled nodes and their edges are excluded, matching what Save persists
    // (see CompositeCanvasStore.toGraphDefinition). Input/Output nodes have no
    // binary but their wiring decides where audio enters and leaves.
    const enabled = [...editingGraph.nodes.values()].filter((n) => !editingGraph.disabledNodes.has(n.node_id));
    const nodes = enabled.filter((n): n is CanvasLeafNode => n.node_kind === "leaf");
    if (nodes.length === 0) return;
    const enabledIds = new Set(enabled.map((n) => n.node_id));
    const edges = [...editingGraph.edges.values()].filter(
      (e) => enabledIds.has(e.from_node_id) && enabledIds.has(e.to_node_id)
    );

    // A leaf still loading has no known version to play yet.
    if (nodes.some((n) => !definitions.has(n.transform_id))) return;
    const distinctTransformIds = [...new Set(nodes.map((n) => n.transform_id))];
    // Never-published leaves come from the draft binary endpoint
    // (/transforms/binaries 404s for them); published ones never do.
    const { draftIds, publishedIds } = splitBinarySources(distinctTransformIds, draftDefs);
    // The version each leaf's ports and params were read from.
    const published = publishedIds.map((id) => ({ id, version: definitions.get(id)?.version }));
    const isLatestPress = useCreatorPlaybackStore.getState().claimStart();
    const [publishedBinaries, draftBinaries] = await Promise.all([
      published.length > 0 ? apiGetTransformBinaries(published) : Promise.resolve([]),
      Promise.all(draftIds.map(async (id) => [id, await apiGetPrimitiveDraftBinary(id)] as const)),
    ]);
    if (!isLatestPress() || useCreatorStore.getState().selectedTransformId !== transformId) return;
    const binaries: Record<number, Uint8Array> = {};
    for (const { transform_id, bytes } of publishedBinaries) binaries[transform_id] = bytes;
    for (const [id, bytes] of draftBinaries) binaries[id] = bytes;

    // Compiled after the fetch so a value tweaked meanwhile isn't lost.
    const { paramOverrides } = useCreatorPlaybackStore.getState();
    const paramKeys: Record<number, string> = {};
    const nodeValues = new Map<number, number[]>();
    for (const n of nodes) {
      const params = definitions.get(n.transform_id)?.params ?? [];
      const key = compositeParamKey(transformId, n.node_id, n.transform_id, params);
      paramKeys[n.node_id] = key;
      const values = paramOverrides[key];
      if (values) nodeValues.set(n.node_id, values);
    }
    const result = compileCompositePlaybackGraph(enabled, edges, definitions, nodeValues);
    if (!result.ok) return;

    const resourceKey = JSON.stringify({
      nodes: nodes.map((n) => [n.node_id, n.transform_id]),
      edges,
    });

    void startPlayback(transformId, resourceKey, result.graph, binaries, paramKeys);
  }

  return { isPlayingThis, isLoading, togglePlayback };
}
