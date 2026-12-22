import { useCompositeCanvasStore, type CanvasLeafNode } from "@/creator/state/CompositeCanvasStore";
import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import { apiGetPrimitiveDraftBinary } from "@/creator/api/TransformDraftsService";
import { splitBinarySources } from "@/creator/domain/leafDefinitions";
import { useDraftLeafDefinitions, useLeafDefinitions } from "./useLeafDefinitions";
import { apiGetTransformBinaries } from "@/shared/catalog/TransformService";
import { process as compileGraphInput, inputPortCountOf, inputPortIndexByName, type GraphInput } from "@/shared/worklet/GraphCompiler";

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

    // Phase 3: disabled nodes and their incident edges are excluded from the
    // Playback/Play compile — same filtering toGraphDefinition() applies for
    // Save (see CompositeCanvasStore.ts) — so Play always reflects exactly
    // what's currently enabled on the canvas. Input/Output boundary nodes are
    // also excluded here — they're pure wiring placeholders with no
    // transform_binary, so GraphCompiler (which only knows how to compile
    // real transform nodes) never sees them; any edge touching one drops out
    // along with it via the enabledIds filter below.
    const nodes = [...editingGraph.nodes.values()].filter(
      (n): n is CanvasLeafNode => n.node_kind === "leaf" && !editingGraph.disabledNodes.has(n.node_id)
    );
    if (nodes.length === 0) return;
    const enabledIds = new Set(nodes.map((n) => n.node_id));
    const enabledLeafById = new Map(nodes.map((n) => [n.node_id, n]));
    const edges = [...editingGraph.edges.values()].filter(
      (e) => enabledIds.has(e.from_node_id) && enabledIds.has(e.to_node_id)
    );

    // A leaf still loading has no known version to play yet.
    if (nodes.some((n) => !definitions.has(n.transform_id))) return;
    const graphInput: GraphInput = {
      nodes: new Map(
        nodes.map((n) => {
          const params = [...(definitions.get(n.transform_id)?.params ?? [])]
            .sort((a, b) => a.param_order - b.param_order)
            .reduce<Record<string, number>>((acc, p) => {
              acc[p.name] = p.default_value;
              return acc;
            }, {});
          return [n.node_id, { id: n.node_id, transformId: n.transform_id, params, inputPortCount: inputPortCountOf(definitions, n.transform_id) }];
        })
      ),
      edges: new Map(
        edges.map((e, i) => {
          const toTransformId = enabledLeafById.get(e.to_node_id)?.transform_id;
          return [
            i,
            {
              id: i,
              fromNodeId: e.from_node_id,
              toNodeId: e.to_node_id,
              toPortIndex: toTransformId != null ? inputPortIndexByName(definitions, toTransformId, e.to_port) : 0,
            },
          ];
        })
      ),
    };

    const result = compileGraphInput(graphInput, definitions);
    if (!result.ok) return;

    const distinctTransformIds = [...new Set(nodes.map((n) => n.transform_id))];
    // Never-published leaves come from the draft binary endpoint
    // (/transforms/binaries 404s for them); published ones never do.
    const { draftIds, publishedIds } = splitBinarySources(distinctTransformIds, draftDefs);
    const [binariesMap, draftBinaries] = await Promise.all([
      publishedIds.length > 0 ? apiGetTransformBinaries(publishedIds) : Promise.resolve(new Map<number, Uint8Array>()),
      Promise.all(draftIds.map(async (id) => [id, await apiGetPrimitiveDraftBinary(id)] as const)),
    ]);
    const binaries: Record<number, Uint8Array> = {};
    for (const [id, bytes] of binariesMap) binaries[id] = bytes;
    for (const [id, bytes] of draftBinaries) binaries[id] = bytes;

    const resourceKey = JSON.stringify({
      nodes: nodes.map((n) => [n.node_id, n.transform_id]),
      edges,
    });

    void startPlayback(transformId, resourceKey, result.graph, binaries, []);
  }

  return { isPlayingThis, isLoading, togglePlayback };
}
