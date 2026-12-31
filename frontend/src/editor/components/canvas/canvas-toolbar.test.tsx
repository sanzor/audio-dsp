import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CanvasToolbar } from "./canvas-toolbar";

type ButtonProps = { onClick: (event: unknown) => void; children: ReactNode };

// The toolbar has no hooks, so it can be called directly and its element tree
// searched without a DOM.
function findButton(node: ReactNode, label: string): ButtonProps | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, label);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<ButtonProps>(node)) return null;
  if (node.type === "button" && node.props.children === label) return node.props;
  return findButton(node.props.children, label);
}

describe("CanvasToolbar", () => {
  it.each([
    ["Save", "onSave"],
    ["Compile", "onCompile"],
    ["Undo", "onUndo"],
    ["Redo", "onRedo"],
  ] as const)("%s click invokes the handler with no arguments", (label, handlerName) => {
    const handler = vi.fn();
    const noop = () => {};
    const tree = CanvasToolbar({
      selectedGraphId: 1,
      hasClearableNodes: true,
      isSaving: false,
      effectsEnabled: false,
      graphPlaybackState: { compiled: false, playable: false, reason: null },
      canActivate: false,
      onCompile: noop,
      onActivate: noop,
      onSave: noop,
      onToggleEffects: noop,
      onFitView: noop,
      onClearNodes: noop,
      onRename: noop,
      onDelete: noop,
      onCopy: noop,
      canUndo: true,
      canRedo: true,
      onUndo: noop,
      onRedo: noop,
      [handlerName]: handler,
    });

    findButton(tree, label)!.onClick({ type: "click" });

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]).toEqual([]);
  });
});
