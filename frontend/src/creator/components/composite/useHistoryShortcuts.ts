import { useEffect } from "react";
import { historyShortcut, OWN_UNDO_SELECTOR } from "@/creator/domain/historyShortcut";

// Undo/redo keys for the composite canvas, off while the user is typing or a
// dialog is open.
export function useHistoryShortcuts(enabled: boolean, undo: () => void, redo: () => void) {
  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      const action = historyShortcut(e);
      if (!action || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest(OWN_UNDO_SELECTOR)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      if (action === "undo") undo();
      else redo();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled, undo, redo]);
}
