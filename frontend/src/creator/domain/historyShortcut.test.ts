import { describe, expect, it } from "vitest";
import { historyShortcut, type ShortcutKeys } from "./historyShortcut";

const press = (key: string, mods: Partial<ShortcutKeys> = {}) =>
  historyShortcut({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe("historyShortcut", () => {
  it("maps Ctrl and Cmd chords", () => {
    expect(press("z", { ctrlKey: true })).toBe("undo");
    expect(press("z", { metaKey: true })).toBe("undo");
    expect(press("Z", { ctrlKey: true, shiftKey: true })).toBe("redo");
    expect(press("z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(press("y", { ctrlKey: true })).toBe("redo");
  });

  it("ignores other chords", () => {
    expect(press("z")).toBeNull();
    expect(press("y", { metaKey: true })).toBeNull();
    expect(press("z", { ctrlKey: true, altKey: true })).toBeNull();
    expect(press("s", { ctrlKey: true })).toBeNull();
  });
});
