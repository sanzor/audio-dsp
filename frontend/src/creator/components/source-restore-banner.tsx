import { useCreatorStore } from "@/creator/state/CreatorStore";
import { deleteBackup } from "@/creator/domain/sourceBackup";
import { backupStorage } from "@/creator/state/sourceBackupSync";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { ToolbarButton } from "./toolbar-button";

interface SourceRestoreBannerProps {
  transformId: number;
  // The code editor is mounted, so a restore can be undone there.
  ready: boolean;
  onRestore: (source: string) => void;
}

export function SourceRestoreBanner({ transformId, ready, onRestore }: SourceRestoreBannerProps) {
  const offer = useCreatorStore((s) => s.sourceRestore);
  const userId = useAuthStore((s) => s.user?.id);
  if (offer?.transformId !== transformId || userId == null) return null;

  const close = () => useCreatorStore.setState({ sourceRestore: null });
  const remove = () => {
    const storage = backupStorage();
    if (storage) deleteBackup(storage, userId, transformId, offer.backup);
    close();
  };

  return (
    <div
      role="region"
      aria-label="Unsaved source backup"
      className="flex items-center gap-2 px-3 py-1 flex-shrink-0 font-mono text-[10px]"
      style={{ color: "#ffd166", borderBottom: "1px solid rgba(255,209,102,0.3)" }}
    >
      <span className="flex-1">
        This browser has unsaved source from {new Date(offer.backup.at).toLocaleString()}.
        {offer.savedChanged && " The saved source has changed since then."}
      </span>
      <ToolbarButton
        variant="save"
        disabled={!ready}
        onClick={() => {
          onRestore(offer.backup.source);
          close();
        }}
        title="Put it in the editor as unsaved changes (Ctrl/Cmd+Z goes back)"
      >
        Restore
      </ToolbarButton>
      <ToolbarButton variant="history" onClick={close} title="Keep it and offer it again later">
        Not now
      </ToolbarButton>
      <ToolbarButton variant="stop" onClick={remove}>
        Delete backup
      </ToolbarButton>
    </div>
  );
}
