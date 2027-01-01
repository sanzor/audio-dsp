import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { primitiveParamKey, seedParamValues } from "@/creator/domain/primitiveParams";
import { parseTransformMetadata } from "@/shared/catalog/TransformService";
import { apiGetPrimitiveDraftBinary } from "@/creator/api/TransformDraftsService";
import { useGetTransformDraft, useTransformAccess } from "@/creator/api/transform-drafts/queries";
import { buildPrimitivePlaybackGraph, PRIMITIVE_PLAYBACK_NODE_ID } from "../playback/creatorTransformPlayback";

// Extracted from code-editor.tsx's original inline play/stop toggle closure so
// the always-visible bottom playback stripe (playback-stripe.tsx) can drive
// the same "Try it" playback session for a primitive transform.
//
// Preview retrieves the binary from the current saved primitive draft. Save
// remains the only action that compiles and updates that binary; Publish is
// still an independent action.
export function usePrimitivePlaybackControls(transformId: number | null) {
  const playbackStatus = useCreatorPlaybackStore((s) => s.status);
  const playbackTransformId = useCreatorPlaybackStore((s) => s.playbackTransformId);
  const stopPlayback = useCreatorPlaybackStore((s) => s.stop);
  const editing = useCreatorStore((s) => s.editingTransformSource);
  const { data: draft } = useGetTransformDraft(transformId);
  // Without edit rights there is no edit buffer: the saved draft is what's shown.
  const access = useTransformAccess(transformId);
  const savedSourceIsOpen =
    access === "other" || (editing?.transformId === transformId && editing.source === draft?.source_code);

  const isPlayingThis =
    transformId != null && playbackTransformId === transformId && playbackStatus !== "idle" && playbackStatus !== "error";
  const isLoading = transformId != null && playbackTransformId === transformId && playbackStatus === "loading";

  async function togglePlayback() {
    if (transformId == null) return;
    if (isPlayingThis) {
      stopPlayback();
      return;
    }
    if (draft == null || !draft.has_binary) return;
    const isLatestPress = useCreatorPlaybackStore.getState().claimStart();
    const wasm = await apiGetPrimitiveDraftBinary(transformId);
    if (!isLatestPress() || useCreatorStore.getState().selectedTransformId !== transformId) return;
    // Read after the fetch so a value tweaked meanwhile isn't lost.
    const params = parseTransformMetadata(draft.metadata_json).params;
    const paramKey = primitiveParamKey(transformId, params);
    const values = seedParamValues(params, useCreatorPlaybackStore.getState().paramOverrides[paramKey]);
    const graph = buildPrimitivePlaybackGraph(values);
    await useCreatorPlaybackStore.getState().play(
      transformId,
      draft.source_code ?? String(transformId),
      graph,
      { [PRIMITIVE_PLAYBACK_NODE_ID]: wasm },
      { [PRIMITIVE_PLAYBACK_NODE_ID]: paramKey },
    );
  }

  return {
    togglePlayback,
    isPlayingThis,
    isLoading,
    canStartPlayback: transformId != null && draft?.kind === "primitive" && draft.has_binary && savedSourceIsOpen,
    disabledReason:
      access === "other"
        ? "The owner has not saved a compiled build of this draft yet."
        : "Save a successfully compiled primitive draft before previewing it.",
  };
}
