import { useEffect, type KeyboardEvent } from "react";
import { useCompositeCanvasStore } from "@/creator/state/CompositeCanvasStore";

// Makes a held arrow key one undo step. Spread the result on an element around
// React Flow: capture runs before React Flow moves the selected nodes.
export function useArrowKeyStep() {
  const holdArrowKey = useCompositeCanvasStore((s) => s.holdArrowKey);
  const releaseArrowKey = useCompositeCanvasStore((s) => s.releaseArrowKey);

  useEffect(() => {
    function onKeyUp(e: globalThis.KeyboardEvent) {
      if (e.key.startsWith("Arrow")) releaseArrowKey();
    }
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseArrowKey);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseArrowKey);
    };
  }, [releaseArrowKey]);

  return {
    onKeyDownCapture: (e: KeyboardEvent) => {
      if (e.key.startsWith("Arrow")) holdArrowKey(e.repeat);
    },
    // A missed release must not swallow the next mouse drag.
    onPointerDownCapture: releaseArrowKey,
  };
}
