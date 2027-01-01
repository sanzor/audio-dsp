import { useEffect, useMemo, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { useCreatorStore, isSourceDirty, isMetadataDirty } from "@/creator/state/CreatorStore";
import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import {
  useGetTransformDraft,
  useSelectedTransformDefinition,
  useTransformAccess,
} from "@/creator/api/transform-drafts/queries";
import { useTransformDraftController } from "@/creator/controllers/TransformDraftController";
import { usePublishGate } from "@/creator/controllers/usePublishGate";
import { PublishControls } from "./publish-controls";
import { validateTransformSource } from "./validateTransformSource";
import { SourceRestoreBanner } from "./source-restore-banner";
import { useSavesRunning } from "@/creator/api/transform-drafts/mutations";
import { restoreOffer } from "@/creator/domain/sourceBackup";
import { backupStorage } from "@/creator/state/sourceBackupSync";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { ToolbarButton } from "./toolbar-button";
import { PRIMITIVE_TRANSFORM_TEMPLATE_SOURCE } from "./primitive-transform-template";

// Save (PUT /draft_transforms/{id}/save) compiles source_code synchronously
// and rejects the whole save with compiler diagnostics if it doesn't build
// — there is no separate compile-ticket stage anymore (see
// agents/decisions/0011-transform-draft-api-reshape.md, superseding
// agents/decisions/0010-remove-ticket-based-compile.md's frontend
// follow-up). "Check" below (POST /draft_transforms/{id}/validate-source)
// is a lightweight, non-persisting way to see those same diagnostics
// without committing a save.

interface FileTab {
  id: string;
  name: string;
  language: string;
}

const OUTPUT_TAB: FileTab = { id: "output", name: "output", language: "text" };

function errorMessage(error: unknown): string | null {
  return error instanceof Error ? error.message : null;
}

export function CreatorCodeEditor() {
  const selectedId = useCreatorStore((s) => s.selectedTransformId);
  const editing = useCreatorStore((s) => s.editingTransformSource);
  const beginEditingTransformSource = useCreatorStore((s) => s.beginEditingTransformSource);
  const updateEditingTransformSource = useCreatorStore((s) => s.updateEditingTransformSource);
  const markTransformSourceSaved = useCreatorStore((s) => s.markTransformSourceSaved);
  const editingMetadata = useCreatorStore((s) => s.editingTransformMetadata);
  const markTransformMetadataSaved = useCreatorStore((s) => s.markTransformMetadataSaved);
  const { data: definition } = useSelectedTransformDefinition(selectedId);
  const { data: draft, isLoading: isDraftLoading } = useGetTransformDraft(selectedId);
  const [activeTab, setActiveTab] = useState("impl");

  const playbackStatus = useCreatorPlaybackStore((s) => s.status);
  const playbackTransformId = useCreatorPlaybackStore((s) => s.playbackTransformId);
  const playbackBypassed = useCreatorPlaybackStore((s) => s.bypassed);
  const setPlaybackBypass = useCreatorPlaybackStore((s) => s.setBypass);

  // Load the editor buffer from the fetched definition once per selected
  // transform — not on every render, and not before the right definition
  // has actually arrived (avoids briefly showing the previous transform's code).
  // Only the owner gets an edit buffer; anyone else sees the saved draft
  // read-only, so nothing can become dirty.
  const access = useTransformAccess(selectedId);
  const canEdit = access === "owner";
  const editingForSelected = canEdit && editing?.transformId === selectedId ? editing : null;
  // A save of this transform still running (it was left and reopened) decides
  // what the saved source is, so the buffer waits for it.
  const savesRunning = useSavesRunning(selectedId ?? -1);
  const userId = useAuthStore((s) => s.user?.id);
  useEffect(() => {
    if (!canEdit || selectedId == null || editingForSelected != null) return;
    if (isDraftLoading || savesRunning > 0) return;
    if (draft?.transform_id !== selectedId) return;
    const saved = draft.source_code || PRIMITIVE_TRANSFORM_TEMPLATE_SOURCE;
    beginEditingTransformSource(selectedId, saved);
    const storage = backupStorage();
    const offer = storage && userId != null ? restoreOffer(storage, userId, selectedId, saved) : null;
    useCreatorStore.setState({ sourceRestore: offer && { ...offer, transformId: selectedId } });
  }, [canEdit, selectedId, draft, isDraftLoading, savesRunning, userId, editingForSelected, beginEditingTransformSource]);
  // Restoring into a mounted editor is an edit Monaco can undo.
  const [editorMounted, setEditorMounted] = useState(false);
  const editorRef = useRef<{ pushUndoStop: () => void } | null>(null);

  const savedCode =
    draft != null && draft.transform_id === selectedId ? draft.source_code || PRIMITIVE_TRANSFORM_TEMPLATE_SOURCE : "";
  const code = canEdit ? (editingForSelected?.source ?? "") : savedCode;
  const isDirty = isSourceDirty(editingForSelected);
  // The Monaco model must be created from the loaded source. Any text pushed
  // into an existing model is an undoable edit, so undo would go back to an
  // empty buffer or another transform's source, with the model's line endings.
  const isSourceLoaded =
    selectedId == null || (canEdit ? editingForSelected != null : draft?.transform_id === selectedId);

  // Mirrors editingForSelected/isDirty above, for the properties panel's
  // name/description buffer — lets Save Draft flush a pending metadata edit
  // even if the sidebar input never lost focus (see
  // agents/decisions/0012-draft-name-description-editable.md's Frontend
  // bullet).
  const metadataForSelected = editingMetadata?.transformId === selectedId ? editingMetadata : null;
  const metadataDirty = isMetadataDirty(metadataForSelected);

  const { handleSaveAsync: saveDraft, saveMutation, handleCheckSource, checkMutation, handlePublish: publishDraft, publishMutation } =
    useTransformDraftController(selectedId ?? -1);
  const publishGate = usePublishGate({
    transformId: selectedId,
    unsaved: isDirty || metadataDirty,
    saving: saveMutation.isPending || savesRunning > 0,
    published: publishMutation.data,
  });

  const validation = useMemo(() => validateTransformSource(code), [code]);

  const isChecking = checkMutation.isPending;
  // Compiler diagnostics can come from either the lightweight Check action
  // or a rejected Save (Save compiles too, and rejects outright on failure)
  // — whichever ran most recently and failed is what the output tab shows.
  const diagnosticsMessage = checkMutation.isError
    ? errorMessage(checkMutation.error)
    : saveMutation.isError
      ? errorMessage(saveMutation.error)
      : null;

  // Tear down any live playback session whenever the selected transform
  // changes (or this editor unmounts) — switching transforms must never
  // leave the previous one's audio session running.
  useEffect(() => {
    return () => {
      useCreatorPlaybackStore.getState().stop();
    };
  }, [selectedId]);

  const isPlayingThis =
    selectedId != null && playbackTransformId === selectedId && playbackStatus !== "idle" && playbackStatus !== "error";

  // Composite transforms never reach this component — creator-workspace.tsx
  // routes kind === "composite" to CompositeCanvas instead, which has its
  // own graph-based Monaco-free authoring flow.
  //
  // This component's own inline Play/Stop button was removed in favor of the
  // always-visible bottom playback stripe (playback-stripe.tsx), which drives
  // the same playback session via primitive-playback-controls.ts's
  // usePrimitivePlaybackControls -- the extracted equivalent of what used to
  // be this component's local play/stop toggle closure. isPlayingThis
  // above is still computed locally since the Bypass toggle below still
  // needs it, and that's a trivial store-only read.

  function handleSave() {
    if (selectedId == null) return;
    if (!isDirty && !metadataDirty) return;

    const source = code;
    // name/description are optional fields folded into this same Save call
    // (agents/decisions/0012-draft-name-description-editable.md) — only
    // included when the metadata buffer is actually dirty, so an unrelated
    // source-only save doesn't uselessly re-send unchanged name/description
    // for the backend to write again. Skip a blank name rather than send
    // one Save will reject anyway; the panel's own blur/Enter commit already
    // surfaces the "Name cannot be empty" error for that case.
    const includeMetadata =
      metadataDirty && metadataForSelected != null && metadataForSelected.name.trim().length > 0;
    const metadataPayload = includeMetadata
      ? { name: metadataForSelected!.name, description: metadataForSelected!.description }
      : {};

    // Not a mutate callback: those are dropped if the Creator is left meanwhile.
    saveDraft({ source_code: source, ...metadataPayload }).then(
      () => {
        markTransformSourceSaved(selectedId, source);
        if (includeMetadata) {
          markTransformMetadataSaved(selectedId, metadataForSelected!.name, metadataForSelected!.description);
        }
        // A switch the prompt was holding for what is now saved.
        useCreatorStore.getState().resolvePendingTransformActionIfSaved();
      },
      () => {} // shown from saveMutation.error
    );
  }

  function handleCheck() {
    if (selectedId == null || !validation.ok || isChecking) return;
    handleCheckSource(code, { onSuccess: () => setActiveTab("impl"), onError: () => setActiveTab("output") });
  }

  function handlePublish() {
    publishGate.startPublish();
    publishDraft({ kind: "primitive" });
  }

  const tabs: FileTab[] = [
    { id: "impl", name: definition ? `${definition.name}.rs` : "untitled.rs", language: "rust" },
    ...(canEdit && diagnosticsMessage != null ? [OUTPUT_TAB] : []),
  ];

  return (
    <div
      className="flex flex-col h-full"
      style={{ backgroundColor: "#1a1a1a", borderTop: "1px solid rgba(255,255,255,0.06)" }}
    >
      {/* Tab bar */}
      <div
        className="flex items-center justify-between px-3 h-8 flex-shrink-0"
        style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", backgroundColor: "var(--bg-darker)" }}
      >
        <div className="flex items-center">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className="flex items-center gap-1.5 h-8 px-3 text-[11px] font-mono transition-colors"
              style={
                activeTab === tab.id
                  ? {
                      color: "#adc6ff",
                      borderBottom: "2px solid #adc6ff",
                      backgroundColor: "rgba(173,198,255,0.06)",
                    }
                  : { color: "var(--text-muted)", opacity: 0.6 }
              }
            >
              {tab.name}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {access === "other" && (
            <span className="font-mono text-[10px]" style={{ color: "var(--text-muted)" }}>
              Read-only: owned by another user
            </span>
          )}
          {canEdit && !validation.ok && !isChecking && (
            <span
              className="font-mono text-[10px] max-w-[280px] truncate"
              title={validation.issues.join(" ")}
              style={{ color: "#ffd166" }}
            >
              {validation.issues[0]}
            </span>
          )}
          {isChecking && (
            <span className="font-mono text-[10px]" style={{ color: "#ffd166" }}>
              Validating…
            </span>
          )}
          {canEdit && checkMutation.isSuccess && !isChecking && (
            <span className="font-mono text-[10px]" style={{ color: "#4ae176" }}>
              Compiles ✓
            </span>
          )}
          {isPlayingThis && (
            <ToolbarButton
              variant="bypass"
              onClick={() => setPlaybackBypass(!playbackBypassed)}
              muted={playbackBypassed}
            >
              {playbackBypassed ? "Bypassed" : "Bypass"}
            </ToolbarButton>
          )}
          {canEdit && diagnosticsMessage != null && (
            <button
              onClick={() => setActiveTab("output")}
              className="font-mono text-[10px] max-w-[280px] truncate"
              title="View full compiler output"
              style={{ color: "#ff6b6b", background: "none", border: "none", padding: 0, cursor: "pointer" }}
            >
              Failed: {diagnosticsMessage}
            </button>
          )}
          {canEdit && (
            <>
              <ToolbarButton
                variant="save"
                onClick={handleSave}
                disabled={selectedId == null || (!isDirty && !metadataDirty) || saveMutation.isPending}
              >
                {saveMutation.isPending ? "Saving…" : "Save Draft"}
              </ToolbarButton>
              <ToolbarButton
                variant="compile"
                onClick={handleCheck}
                disabled={selectedId == null || !validation.ok || isChecking}
                title={!validation.ok ? validation.issues.join(" ") : undefined}
              >
                {isChecking ? "Validating…" : "Validate"}
              </ToolbarButton>
              <PublishControls gate={publishGate} onPublish={handlePublish} title={publishMutation.error?.message} />
              {publishMutation.isError && (
                <span
                  className="font-mono text-[10px] max-w-[240px] truncate"
                  title={publishMutation.error.message}
                  style={{ color: "#ff6b6b" }}
                >
                  {publishMutation.error.message}
                </span>
              )}
            </>
          )}
          <span
            className="font-mono font-bold px-2 py-0.5 rounded text-[10px]"
            style={{ color: "#ffb786", border: "1px solid rgba(255,183,134,0.3)" }}
          >
            RUST (WASM)
          </span>
        </div>
      </div>

      {canEdit && activeTab !== "output" && selectedId != null && (
        <SourceRestoreBanner
          transformId={selectedId}
          ready={editorMounted && editingForSelected != null}
          onRestore={(source) => {
            // Its own undo step, apart from anything typed before.
            editorRef.current?.pushUndoStop();
            updateEditingTransformSource(source);
          }}
        />
      )}

      {/* Monaco editor / output panel */}
      <div className="flex-1 min-h-0">
        {activeTab === "output" && canEdit ? (
          <pre
            className="w-full h-full overflow-auto m-0 p-3 text-[11px] font-mono whitespace-pre-wrap"
            style={{ color: "#ff8a8a" }}
          >
            {diagnosticsMessage ?? "No output."}
          </pre>
        ) : isSourceLoaded ? (
          <Editor
            // One editor and model per transform; unmounting disposes both.
            key={selectedId ?? "none"}
            height="100%"
            language={tabs.find((t) => t.id === activeTab)?.language ?? "rust"}
            value={code}
            onMount={(editor) => {
              editorRef.current = editor;
              setEditorMounted(true);
              editor.onDidDispose(() => setEditorMounted(false));
            }}
            onChange={(value) => {
              if (canEdit) updateEditingTransformSource(value ?? "");
            }}
            theme="vs-dark"
            options={{
              readOnly: !canEdit,
              domReadOnly: !canEdit,
              fontSize: 13,
              fontFamily: "JetBrains Mono, monospace",
              minimap: { enabled: false },
              lineNumbers: "on",
              scrollBeyondLastLine: false,
              renderLineHighlight: "line",
              padding: { top: 8, bottom: 8 },
              scrollbar: { verticalScrollbarSize: 4, horizontalScrollbarSize: 4 },
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
