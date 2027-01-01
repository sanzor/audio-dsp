import type { PublishStatus } from "@/creator/controllers/usePublishGate";
import { ToolbarButton } from "./toolbar-button";

interface PublishControlsProps {
  gate: PublishStatus;
  onPublish: () => void;
  title?: string;
}

export function PublishControls({ gate, onPublish, title }: PublishControlsProps) {
  return (
    <>
      <ToolbarButton variant="publish" onClick={onPublish} disabled={gate.disabled} title={title}>
        {gate.publishing ? "Publishing…" : "Publish"}
      </ToolbarButton>
      {gate.blockedReason != null && (
        <span className="font-mono text-[10px]" style={{ color: "#ffd166" }}>
          {gate.blockedReason}
        </span>
      )}
      {gate.confirmation != null && (
        <span role="status" className="font-mono text-[10px]" style={{ color: "#4ae176" }}>
          {gate.confirmation}
        </span>
      )}
    </>
  );
}
