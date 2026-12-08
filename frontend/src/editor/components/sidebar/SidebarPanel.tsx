import { Plus } from "lucide-react";
import { NavMain } from "./nav-main";
import type { TrackMetaViewModel } from "@/editor/domain/Track/TrackMetaViewModel";
import type { RightClickContext } from "@/editor/state/UIStore";

interface SidebarPanelProps {
  tracks: TrackMetaViewModel[];
  onAddTrackClick: () => void;
  onRightClick: (ctx: RightClickContext) => void;
}

export function SidebarPanel({ tracks, onAddTrackClick, onRightClick }: SidebarPanelProps) {
  return (
    <>
      <div className="panel-header flex items-center justify-between">
        <span>Tracks</span>
        <button
          onClick={onAddTrackClick}
          className="w-6 h-6 rounded flex items-center justify-center hover:bg-white/10 transition-colors"
          title="Add Track"
          style={{ background: "none", border: "none", padding: 0, cursor: "pointer" }}
        >
          <Plus className="w-4 h-4" style={{ color: "var(--text-muted)" }} />
        </button>
      </div>
      <div className="panel-content">
        <NavMain tracks={tracks} onRightClick={onRightClick} />
      </div>
    </>
  );
}
