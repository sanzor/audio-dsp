import { useMemo } from "react";
import { useListTransforms, usePublishedTransforms } from "@/shared/catalog/queries";
import { useResolveTransformDrafts } from "@/creator/api/transform-drafts/queries";
import { paletteGroups, type PaletteItem } from "@/creator/domain/paletteGroups";
import { splitByOwnership } from "@/creator/domain/transformOwnership";
import { useAuthStore } from "@/shared/auth/stores/authStore";

// The composite canvas's own palette: the I/O boundary blocks (static, not
// fetched) plus "the store" -- published transforms draggable onto the
// canvas as leaves, and saved primitive drafts. Composites can't be leaves
// yet, and a draft without a saved build has no artifact for
// graph-worklet.js to instantiate. usePublishedTransforms already only
// returns published rows (GET /v1/workspaces/{id}/transforms/published), so
// no per-row published check is needed here -- unlike the general
// transforms-sidebar.tsx browse/select/edit/delete list, which deliberately
// includes unpublished drafts and has nothing to do with dragging.
export function CompositePalette() {
  const { data: publishedTransforms = [] } = usePublishedTransforms();

  // Drafts: every usable primitive with a saved successful build, the
  // caller's own and others', usable as leaves at their last-saved state
  // before being published.
  const userId = useAuthStore((s) => s.user?.id);
  const listQuery = useListTransforms();
  const rows = useMemo(() => listQuery.data ?? [], [listQuery.data]);
  const draftsQuery = useResolveTransformDrafts(useMemo(() => rows.map((t) => t.transform_id), [rows]));
  const { myDrafts, otherDrafts, store } = paletteGroups({
    drafts: draftsQuery.data ?? [],
    published: publishedTransforms,
    ownIds: new Set(splitByOwnership(rows, userId).mine.map((t) => t.transform_id)),
    usableIds: new Set(rows.map((t) => t.transform_id)),
    draftsResolved: draftsQuery.isSuccess || rows.length === 0,
  });

  // Static UI affordances. Distinct dataTransfer key so composite-canvas.tsx's
  // onDrop can tell an IO-node drop apart from a transform-leaf drop.
  function onIoDragStart(e: React.DragEvent, direction: "input" | "output") {
    e.dataTransfer.setData("application/composite-io", JSON.stringify({ direction }));
    e.dataTransfer.effectAllowed = "move";
  }

  function onTransformDragStart(e: React.DragEvent, transformId: number, name: string) {
    e.dataTransfer.setData("application/transform", JSON.stringify({ transformId, name }));
    e.dataTransfer.effectAllowed = "move";
  }

  function renderItem(t: PaletteItem, title: string) {
    return (
      <div
        key={t.transform_id}
        draggable
        onDragStart={(e) => onTransformDragStart(e, t.transform_id, t.name)}
        title={title}
        className="px-2 py-1.5 rounded text-xs cursor-grab truncate"
        style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(255,255,255,0.08)", color: "var(--text-muted)" }}
      >
        {t.name}
      </div>
    );
  }

  return (
    <aside
      className="flex flex-col w-36 flex-shrink-0 overflow-hidden"
      style={{ backgroundColor: "var(--bg-darker)", borderRight: "1px solid rgba(255,255,255,0.06)" }}
    >
      <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          COMPOSITE I/O
        </span>
      </div>
      <div className="p-2 flex flex-col gap-1">
        <div
          draggable
          onDragStart={(e) => onIoDragStart(e, "input")}
          className="px-2 py-1.5 rounded text-xs cursor-grab"
          style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(173,198,255,0.25)", color: "#adc6ff" }}
        >
          Input
        </div>
        <div
          draggable
          onDragStart={(e) => onIoDragStart(e, "output")}
          className="px-2 py-1.5 rounded text-xs cursor-grab"
          style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(74,225,118,0.25)", color: "#4ae176" }}
        >
          Output
        </div>
      </div>

      <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          MY DRAFTS
        </span>
      </div>
      <div className="max-h-32 overflow-y-auto p-2 flex flex-col gap-1">
        {myDrafts.length === 0 && (
          <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
            No saved primitives yet.
          </span>
        )}
        {myDrafts.map((t) => renderItem(t, "Last saved state; must be published before this composite can be"))}
      </div>

      <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          EVERYONE'S DRAFTS
        </span>
      </div>
      <div className="max-h-32 overflow-y-auto p-2 flex flex-col gap-1">
        {otherDrafts.length === 0 && (
          <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
            None.
          </span>
        )}
        {otherDrafts.map((t) => renderItem(t, "Another user's last saved state; they must publish it before this composite can be"))}
      </div>

      <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          STORE
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
        {store.length === 0 && (
          <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
            No published transforms yet.
          </span>
        )}
        {store.map((t) => renderItem(t, "Drag onto the canvas to insert"))}
      </div>
    </aside>
  );
}
