import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

// The status is its own component, so it is found by type and called.
function statusText(saveStatus: Parameters<typeof CanvasToolbar>[0]["saveStatus"]): string {
  const noop = () => {};
  const tree = CanvasToolbar({
    selectedGraphId: 1, hasClearableNodes: true, isSaving: false, effectsEnabled: false,
    graphPlaybackState: { compiled: false, playable: false, reason: null }, canActivate: false,
    onCompile: noop, onActivate: noop, onSave: noop, onToggleEffects: noop, onFitView: noop,
    onClearNodes: noop, onRename: noop, onDelete: noop, onCopy: noop,
    canUndo: false, canRedo: false, onUndo: noop, onRedo: noop, saveStatus,
  });
  return renderToStaticMarkup(tree).match(/aria-label="Save status"[^>]*>(.*?)<\/span>/)?.[1] ?? "";
}

describe("CanvasToolbar save status", () => {
  const status = { status: null, failure: null, failedElsewhere: false };

  it.each([
    [{ ...status, status: "saving" as const }, "Saving…"],
    [{ ...status, status: "saved" as const }, "Saved"],
    [{ ...status, status: "failed" as const, failure: "Forbidden" }, "Not saved: Forbidden"],
    [{ ...status, status: "saved" as const, failedElsewhere: true }, "Not saved: another graph"],
    [status, ""],
  ])("%o reads %s", (saveStatus, text) => {
    expect(statusText(saveStatus)).toBe(text);
  });
});
