import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { compositeAutosaver } from "@/creator/state/compositeAutosave";
import { startCreatorSaving } from "@/creator/state/creatorSaving";
import { CreatorHeader } from "./header";
import { TransformsSidebar } from "./transforms-sidebar";
import { CreatorWorkspace } from "./creator-workspace";
import { TransformPropertiesPanel } from "./transform-properties-panel";
import { PlaybackStripe } from "./playback-stripe";
import { CreatorStatusBar } from "./creator-status-bar";
import { UnsavedCreatorChangesModal } from "./unsaved-creator-changes-modal";
import { SourcesPanelModal } from "./sources-panel-modal";
import { CreatorTransformModals } from "./transform-modals";

type BuildTab = "build" | "test" | "deploy";

export function CreatorShell() {
  const [activeTab, setActiveTab] = useState<BuildTab>("build");
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const queryClient = useQueryClient();
  useEffect(() => {
    startCreatorSaving(queryClient);
    // Leaving the Creator saves at once.
    return () => compositeAutosaver.flushAll();
  }, [queryClient]);

  return (
    <div
      className="h-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: "var(--bg-darkest)", color: "var(--text-main)" }}
    >
      <CreatorHeader activeTab={activeTab} onTabChange={setActiveTab} onOpenSources={() => setSourcesOpen(true)} />

      <div className="flex flex-1 overflow-hidden">
        <TransformsSidebar />
        <CreatorWorkspace />
        <TransformPropertiesPanel />
      </div>

      <PlaybackStripe />

      <CreatorStatusBar />

      <CreatorTransformModals />
      <UnsavedCreatorChangesModal />
      <SourcesPanelModal open={sourcesOpen} onClose={() => setSourcesOpen(false)} />
    </div>
  );
}
