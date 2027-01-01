import { WAITING_FOR_TRANSFORMS } from "@/editor/audio/pipeline/compileWaiter";
import type { SaveCompileStatusState } from "./save-compile-status-overlay";

// What the overlay says about the compile that follows a save.
export function saveCompileView(
  pending: boolean,
  waiting: boolean,
  error: string | null,
): { saveCompileState: SaveCompileStatusState; saveCompileMessage: string | null } {
  if (pending && waiting) return { saveCompileState: "waiting", saveCompileMessage: WAITING_FOR_TRANSFORMS };
  if (error != null) return { saveCompileState: "error", saveCompileMessage: error };
  return { saveCompileState: "hidden", saveCompileMessage: null };
}
