import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useCreatorStore } from "./CreatorStore";
import { useAuthStore } from "@/shared/auth/stores/authStore";
import { restoreOffer } from "@/creator/domain/sourceBackup";

const values = new Map<string, string>();
const storage = {
  getItem: (k: string) => values.get(k) ?? null,
  setItem: (k: string, v: string) => void values.set(k, v),
  removeItem: (k: string) => void values.delete(k),
};
const creator = () => useCreatorStore.getState();
const backedUp = (transformId = 1): string | null =>
  JSON.parse(values.get(`audio-dsp-source-backup:u:${transformId}`) ?? "{}").current?.source ?? null;

let sync: typeof import("./sourceBackupSync");

beforeAll(async () => {
  vi.stubGlobal("localStorage", storage);
  sync = await import("./sourceBackupSync");
});

beforeEach(() => {
  vi.useFakeTimers();
  useCreatorStore.setState({ editingTransformSource: null });
  values.clear();
  useAuthStore.setState({ user: { id: "u" } as never });
});

const edit = (source: string) => {
  creator().updateEditingTransformSource(source);
  vi.advanceTimersByTime(1_000);
};

describe("source backup", () => {
  it("is written debounced and removed when the edits are saved", () => {
    creator().beginEditingTransformSource(1, "a");
    creator().updateEditingTransformSource("ab");
    expect(values.size).toBe(0);
    vi.advanceTimersByTime(1_000);
    expect(backedUp()).toBe("ab");
    creator().markTransformSourceSaved(1, "ab");
    vi.advanceTimersByTime(1_000);
    expect(values.size).toBe(0);
  });

  it("keeps the edits made while a save ran", () => {
    creator().beginEditingTransformSource(1, "a");
    edit("ab");
    edit("abc");
    creator().markTransformSourceSaved(1, "ab");
    vi.advanceTimersByTime(1_000);
    expect(restoreOffer(storage, "u", 1, "ab")).toMatchObject({ backup: { source: "abc" }, savedChanged: false });
  });

  it("is removed when the edits are undone, but not by loading the saved source", () => {
    creator().beginEditingTransformSource(1, "a");
    edit("ab");
    useCreatorStore.setState({ editingTransformSource: null });
    creator().beginEditingTransformSource(1, "a");
    vi.advanceTimersByTime(1_000);
    expect(backedUp()).toBe("ab");
    edit("ab");
    edit("a");
    expect(values.size).toBe(0);
  });

  it("writes what is waiting when another buffer replaces it, and drops it on discard", () => {
    creator().beginEditingTransformSource(1, "a");
    creator().updateEditingTransformSource("ab");
    creator().beginEditingTransformSource(2, "z");
    expect(backedUp()).toBe("ab");
    creator().updateEditingTransformSource("zz");
    sync.dropSourceBackup(2);
    vi.advanceTimersByTime(1_000);
    expect(backedUp(2)).toBeNull();
  });

  it("never breaks editing when storage throws", () => {
    const setItem = vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    creator().beginEditingTransformSource(1, "a");
    expect(() => edit("ab")).not.toThrow();
    expect(creator().editingTransformSource?.source).toBe("ab");
    setItem.mockRestore();
  });
});
