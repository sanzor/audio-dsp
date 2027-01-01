import { useSaveNoticeStore } from "@/editor/api/graphs/graphAutosave";

export function SaveNotice() {
  const message = useSaveNoticeStore((s) => s.message);
  if (!message) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-4 right-4 z-[100] flex max-w-md items-start gap-3 rounded-md border px-3 py-2 text-xs"
      style={{ background: "rgba(15, 23, 42, 0.96)", borderColor: "rgba(248, 113, 113, 0.45)", color: "var(--text-main)" }}
    >
      <span>{message}</span>
      <button type="button" aria-label="Dismiss" onClick={() => useSaveNoticeStore.setState({ message: null })}>
        ×
      </button>
    </div>
  );
}
