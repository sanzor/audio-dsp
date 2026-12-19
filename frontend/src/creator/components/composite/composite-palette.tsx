import { useMemo } from "react";
import { useListTransforms, usePublishedTransforms } from "@/shared/catalog/queries";
import { useResolveTransformDrafts } from "@/creator/api/transform-drafts/queries";

// The composite canvas's own palette: the I/O boundary blocks (static, not
// fetched) plus "the store" -- published transforms draggable onto the
// canvas as leaves. Only a published primitive is draggable: composites
// can't be leaves yet, and an unpublished draft has no resolvable artifact
// for graph-worklet.js to instantiate. usePublishedTransforms already only
// returns published rows (GET /v1/workspaces/{id}/transforms/published), so
// no per-row published check is needed here -- unlike the general
// transforms-sidebar.tsx browse/select/edit/delete list, which deliberately
// includes the caller's own unpublished drafts and has nothing to do with
// dragging.
export function CompositePalette() {
  const { data: publishedTransforms = [] } = usePublishedTransforms();

  // MY DRAFTS: the caller's own primitives with a saved successful build,
  // usable as leaves at their last-saved state before being published.
  // Own transforms appear only here, not under STORE.
  const ownQuery = useListTransforms();
  const ownRows = useMemo(() => ownQuery.data?.pages.flatMap((p) => p.transforms) ?? [], [ownQuery.data]);
  const ownIds = useMemo(() => new Set(ownRows.map((t) => t.transform_id)), [ownRows]);
  const draftsQuery = useResolveTransformDrafts(useMemo(() => ownRows.map((t) => t.transform_id), [ownRows]));
  const myDrafts = useMemo(
    () =>
      (draftsQuery.data ?? [])
        .filter((d) => d.kind === "primitive" && d.has_binary && ownIds.has(d.transform_id))
        .map((d) => ({ transform_id: d.transform_id, name: d.name || `Transform ${d.transform_id}` })),
    [draftsQuery.data, ownIds]
  );
  // Only hide own published primitives from STORE once they are actually
  // listed under MY DRAFTS; while the drafts resolve is loading/failed, keep
  // them under STORE so they never vanish from both.
  const draftsResolved = draftsQuery.isSuccess || ownRows.length === 0;
  const draggableLeaves = publishedTransforms.filter(
    (t) => t.kind === "primitive" && !(draftsResolved && ownIds.has(t.transform_id))
  );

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
      <div className="max-h-40 overflow-y-auto p-2 flex flex-col gap-1">
        {myDrafts.length === 0 && (
          <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
            No saved primitives yet.
          </span>
        )}
        {myDrafts.map((t) => (
          <div
            key={t.transform_id}
            draggable
            onDragStart={(e) => onTransformDragStart(e, t.transform_id, t.name)}
            title="Last saved state; must be published before this composite can be"
            className="px-2 py-1.5 rounded text-xs cursor-grab truncate"
            style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(255,255,255,0.08)", color: "var(--text-muted)" }}
          >
            {t.name}
          </div>
        ))}
      </div>

      <div className="px-3 py-2" style={{ borderBottom: "1px solid rgba(255,255,255,0.06)", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <span className="text-[10px] font-mono font-bold" style={{ color: "var(--text-main)" }}>
          STORE
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
        {draggableLeaves.length === 0 && (
          <span className="text-[10px]" style={{ color: "var(--text-muted)", opacity: 0.7 }}>
            No published transforms yet.
          </span>
        )}
        {draggableLeaves.map((t) => (
          <div
            key={t.transform_id}
            draggable
            onDragStart={(e) => onTransformDragStart(e, t.transform_id, t.name)}
            title="Drag onto the canvas to insert"
            className="px-2 py-1.5 rounded text-xs cursor-grab truncate"
            style={{ backgroundColor: "var(--bg-dark)", border: "1px solid rgba(255,255,255,0.08)", color: "var(--text-muted)" }}
          >
            {t.name}
          </div>
        ))}
      </div>
    </aside>
  );
}
