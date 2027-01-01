import type { SaveStatus } from "@/creator/domain/draftAutosaver";

const SHOWN: Record<SaveStatus, { label: string; color: string }> = {
  saved: { label: "Saved", color: "var(--text-muted)" },
  saving: { label: "Saving…", color: "var(--text-muted)" },
  unsaved: { label: "Not saved", color: "#ffd166" },
  failed: { label: "Not saved", color: "#ff6b6b" },
};

export function CompositeSaveStatus({ status, error }: { status: SaveStatus; error: Error | null }) {
  const { label, color } = SHOWN[status];
  return (
    <span data-testid="composite-save-status" className="font-mono text-[10px]" title={error?.message} style={{ color }}>
      {label}
    </span>
  );
}
