// Wires the draft autosaver to the composite canvas and the name/description
// buffer. Every composite save goes through `compositeAutosaver`: autosave,
// Save Draft, leaving and Publish.
import type { QueryClient } from "@tanstack/react-query";
import { apiSaveTransform, type SaveDraftParams } from "@/creator/api/TransformDraftsService";
import { applySavedDraft } from "@/creator/api/transform-drafts/applySavedDraft";
import { DraftAutosaver } from "@/creator/domain/draftAutosaver";
import type { TransformDraftDefinition } from "@/creator/domain/TransformDraftDefinition";
import { useCompositeCanvasStore } from "@/creator/state/CompositeCanvasStore";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { HttpError } from "@/shared/api/http";
import type { CompositeGraphDefinition } from "@/shared/domain/Transform/CompositeGraphDefinition";

export interface CompositeDraftContent {
  // editingGraph.revision the graph was read at.
  revision: number;
  graph_definition: CompositeGraphDefinition;
  name?: string;
  description?: string;
}

// Refused for what was sent or by whom; the same request cannot succeed later.
const isPermanent = (error: unknown) =>
  error instanceof HttpError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);

// A save with no answer would hold back every later one. Composite saves don't
// compile, so this is far longer than one takes.
export const SEND_TIMEOUT_MS = 30_000;

async function sendWithTimeout(id: number, params: SaveDraftParams) {
  const abort = new AbortController();
  const timer = setTimeout(
    () => abort.abort(new Error("Saving got no answer from the server.")),
    SEND_TIMEOUT_MS,
  );
  try {
    return await apiSaveTransform(id, params, abort.signal);
  } finally {
    clearTimeout(timer);
  }
}

let queryClient: QueryClient | null = null;

export const connectCompositeAutosave = (qc: QueryClient) => {
  queryClient = qc;
};

export const compositeAutosaver = new DraftAutosaver<CompositeDraftContent, TransformDraftDefinition>({
  send: (id, { graph_definition, name, description }) =>
    sendWithTimeout(id, {
      graph_definition,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
    }),
  onSaved: (id, content, draft) => {
    // Only moves the saved baselines; the canvas is never changed.
    useCompositeCanvasStore.getState().markSaved(content.revision);
    const buffer = useCreatorStore.getState().editingTransformMetadata;
    if (buffer?.transformId === id && (content.name !== undefined || content.description !== undefined)) {
      useCreatorStore
        .getState()
        .markTransformMetadataSaved(
          id,
          content.name ?? buffer.originalName,
          content.description ?? buffer.originalDescription,
        );
    }
    if (queryClient) applySavedDraft(queryClient, draft);
  },
  isPermanent,
  timers: {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
});

// True while the previous user's work is being dropped: the stores still hold it
// while they are cleared, and none of it may be collected or sent.
let dropping = false;

/** Forgets all pending content and lets `clearStores` empty the stores. */
export function dropCompositeAutosave(clearStores: () => void) {
  dropping = true;
  try {
    compositeAutosaver.reset();
    clearStores();
  } finally {
    dropping = false;
  }
}

// Hands the open composite's unsaved work to the autosaver.
function collect() {
  if (dropping) return;
  const canvas = useCompositeCanvasStore.getState();
  const graph = canvas.editingGraph;
  if (!graph) return;
  const id = graph.transformId;
  compositeAutosaver.hold(id, canvas.dragStart != null || canvas.arrowKeyHeld);

  const stored = useCreatorStore.getState().editingTransformMetadata;
  const buffer = stored?.transformId === id ? stored : null;
  const pending = compositeAutosaver.unsaved(id);
  // A blank name is refused by Save, so it is never sent and is not, by itself,
  // something to save.
  const validName = buffer && buffer.name.trim().length > 0 ? buffer.name : undefined;
  const metadataUnsaved =
    buffer != null &&
    ((validName !== undefined && validName !== buffer.originalName) ||
      buffer.description !== buffer.originalDescription);
  // Pending with nothing unsaved: an edit was reverted while an older one is on its way.
  if (!canvas.isDirty() && !metadataUnsaved && !pending) return;

  let name = pending?.name;
  let description = pending?.description;
  if (buffer && (metadataUnsaved || name !== undefined || description !== undefined)) {
    name = validName;
    description = buffer.description;
  }
  compositeAutosaver.update(
    id,
    { revision: graph.revision, graph_definition: canvas.toGraphDefinition(), name, description },
    JSON.stringify([graph.revision, name, description]),
  );
}

const leave = (id: number) => {
  if (!dropping) void compositeAutosaver.flush(id).catch(() => {});
};

useCompositeCanvasStore.subscribe((state, previous) => {
  const left = previous.editingGraph?.transformId;
  collect();
  if (left != null && state.editingGraph?.transformId !== left) {
    // A gesture cut off by closing must not hold back later retries.
    compositeAutosaver.hold(left, false);
    leave(left);
  }
});

useCreatorStore.subscribe((state, previous) => {
  if (state.editingTransformMetadata !== previous.editingTransformMetadata) collect();
  if (previous.selectedTransformId != null && state.selectedTransformId !== previous.selectedTransformId) {
    leave(previous.selectedTransformId);
  }
});
