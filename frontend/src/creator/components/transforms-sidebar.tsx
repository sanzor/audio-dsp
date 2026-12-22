import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useListTransforms } from "@/shared/catalog/queries";
import { useResolveTransformDrafts } from "@/creator/api/transform-drafts/queries";
import { splitByOwnership } from "@/creator/domain/transformOwnership";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { useTransformDraftController } from "@/creator/controllers/TransformDraftController";
import { creatorToolbarColors } from "./creatorToolbarColors";
import type { TransformSummary } from "@/shared/domain/Transform/TransformSummary";

// Persistent per-kind color used for the small dot before each row's name --
// sibling convention to composite-node-header.tsx's SAFETY_COLOR (a style
// reference only, not reused directly: that one is a three-state
// safe/load-bearing/disabled indicator, this is a fixed two-state kind
// indicator that never changes for a given row).
const KIND_DOT_COLOR: Record<TransformSummary["kind"], string> = {
  primitive: creatorToolbarColors.blue.color,
  composite: creatorToolbarColors.pink.color,
};

const KIND_LABEL: Record<TransformSummary["kind"], string> = {
  primitive: "Primitive transform",
  composite: "Composite transform",
};

export function TransformsSidebar() {
  const [filter, setFilter] = useState("");
  // Tracks which row's delete failed (e.g. 409 — already published), so the
  // error can be shown inline next to that specific row rather than
  // globally, mirroring the inline error pattern already used for
  // publish errors in code-editor.tsx.
  const [deleteErrorFor, setDeleteErrorFor] = useState<{ transformId: number; message: string } | null>(null);

  const selectedId = useCreatorStore((s) => s.selectedTransformId);
  const requestSelectTransform = useCreatorStore((s) => s.requestSelectTransform);
  const requestCreateTransform = useCreatorStore((s) => s.requestCreateTransform);
  const { handleDeleteTransform, deleteTransformMutation } = useTransformDraftController();

  const query = useListTransforms();
  const userId = useAuthStore((s) => s.user?.id);

  async function onDelete(transformId: number, e: React.MouseEvent) {
    e.stopPropagation();
    setDeleteErrorFor(null);
    try {
      await handleDeleteTransform(transformId);
    } catch (error) {
      setDeleteErrorFor({ transformId, message: error instanceof Error ? error.message : "Failed to delete" });
    }
  }

  const allTransforms = useMemo(() => query.data ?? [], [query.data]);

  // Merge each row's bucket-3 (published) summary with its resolved bucket-2
  // draft, so a Save-edited name/description shows up here without any
  // backend sync (see agents/decisions/0012-draft-name-description-editable.md's
  // addendum — this replaces an earlier, reverted backend-sync approach).
  // `get_transform_drafts` fails its entire batch on the first
  // access-denied id, so a resolve failure (or an id simply missing from
  // the response) falls back to the bucket-3 display for that row rather
  // than blanking the whole list.
  const transformIds = useMemo(() => allTransforms.map((t) => t.transform_id), [allTransforms]);
  const draftsQuery = useResolveTransformDrafts(transformIds);
  const draftsById = useMemo(() => {
    const map = new Map<number, { name: string | null; description: string | null }>();
    for (const draft of draftsQuery.data ?? []) {
      map.set(draft.transform_id, { name: draft.name, description: draft.description });
    }
    return map;
  }, [draftsQuery.data]);

  const displayTransforms = useMemo(
    () =>
      allTransforms.map((t) => {
        const draft = draftsById.get(t.transform_id);
        return {
          ...t,
          name: draft?.name || t.name,
          description: draft ? draft.description ?? undefined : t.description,
        };
      }),
    [allTransforms, draftsById]
  );

  const filtered = filter
    ? displayTransforms.filter((t) => t.name.toLowerCase().includes(filter.toLowerCase()))
    : displayTransforms;

  const { mine, others } = splitByOwnership(filtered, userId);
  const groups = [
    { label: "MINE", rows: mine, owned: true },
    { label: "EVERYONE'S", rows: others, owned: false },
  ].filter((group) => group.rows.length > 0);

  function renderRow(t: (typeof filtered)[number], owned: boolean) {
    const isSelected = selectedId === t.transform_id;

    const rowStyle: React.CSSProperties = isSelected
      ? { color: "#adc6ff", borderLeft: "2px solid #adc6ff", backgroundColor: "rgba(173,198,255,0.08)" }
      : { color: "var(--text-muted)", borderLeft: "2px solid transparent" };

    return (
      <div key={t.transform_id} className="group relative">
        <button
          onClick={() => requestSelectTransform(t.transform_id)}
          className="w-full flex flex-col h-auto py-2 pl-4 pr-8 text-left transition-colors"
          style={rowStyle}
          title={owned ? undefined : "Owned by another user (read-only)"}
        >
          <span className="flex items-center gap-1.5 w-full min-w-0">
            <span
              className="w-1.5 h-1.5 rounded-full flex-shrink-0"
              style={{ backgroundColor: KIND_DOT_COLOR[t.kind] }}
              title={KIND_LABEL[t.kind]}
            />
            <span className="text-xs truncate">{t.name}</span>
          </span>
          {t.description && (
            <span
              className="text-[10px] mt-0.5 truncate w-full"
              style={{ color: "var(--text-muted)", opacity: 0.7 }}
            >
              {t.description}
            </span>
          )}
        </button>
        {owned && (
          <button
            onClick={(e) => onDelete(t.transform_id, e)}
            disabled={deleteTransformMutation.isPending}
            title="Delete draft (only allowed if never published)"
            className="absolute right-2 top-2 w-5 h-5 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-white/10 transition-opacity"
            style={{ background: "none", border: "none", padding: 0, cursor: "pointer" }}
          >
            <Trash2 className="w-3 h-3" style={{ color: "#ff8a8a" }} />
          </button>
        )}
        {deleteErrorFor != null && deleteErrorFor.transformId === t.transform_id && (
          <div
            className="px-4 pb-1.5 text-[10px] font-mono truncate"
            title={deleteErrorFor.message}
            style={{ color: "#ff8a8a" }}
          >
            {deleteErrorFor.message}
          </div>
        )}
      </div>
    );
  }

  return (
    <aside
      className="flex flex-col w-64 flex-shrink-0 overflow-hidden"
      style={{
        backgroundColor: "var(--bg-darker)",
        borderRight: "1px solid rgba(255,255,255,0.06)",
      }}
    >
      {/* Header */}
      <div
        className="px-3 py-2.5 flex items-center justify-between"
        style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}
      >
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          TRANSFORMS
        </span>
        <button
          onClick={requestCreateTransform}
          className="w-6 h-6 rounded flex items-center justify-center hover:bg-white/10 transition-colors"
          title="New Transform"
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer" }}
        >
          <Plus className="w-4 h-4" style={{ color: "var(--text-muted)" }} />
        </button>
      </div>

      {/* Filter input */}
      <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <input
          type="text"
          placeholder="Filter..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="w-full rounded px-2 py-1 text-xs"
          style={{
            backgroundColor: "var(--bg-dark)",
            border: "1px solid rgba(255,255,255,0.08)",
            color: "var(--text-main)",
            outline: "none",
          }}
        />
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto py-1">
        {query.isLoading && (
          <div className="px-4 py-3 text-xs" style={{ color: "var(--text-muted)" }}>
            Loading...
          </div>
        )}
        {groups.map((group) => (
          <div key={group.label}>
            <div className="px-4 pt-2 pb-1 text-[9px] font-mono" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
              {group.label}
            </div>
            {group.rows.map((t) => renderRow(t, group.owned))}
          </div>
        ))}

        {!query.isLoading && filtered.length === 0 && (
          <div className="px-4 py-3 text-xs" style={{ color: "var(--text-muted)" }}>
            {filter ? "No matches." : "No transforms yet."}
          </div>
        )}
      </div>
    </aside>
  );
}
