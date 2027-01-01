import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hasUnsavedCreatorWork, startCreatorSaving } from "./creatorSaving";
import { compositeAutosaver } from "./compositeAutosave";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";
import { useCreatorStore } from "./CreatorStore";
import { useTransformDraftStore } from "./TransformDraftStore";
import { MAX_MS } from "@/creator/domain/draftAutosaver";
import { restoreOffer } from "@/creator/domain/sourceBackup";
import { apiSaveTransform } from "@/creator/api/TransformDraftsService";
import { useAuthStore } from "@/shared/auth/stores/authStore";

vi.mock("@/creator/api/TransformDraftsService", () => ({
  apiSaveTransform: vi.fn(),
}));

const canvas = () => useCompositeCanvasStore.getState();
const creator = () => useCreatorStore.getState();
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const signIn = (id: string) => useAuthStore.setState({ user: { id } as never });
const signOut = () => useAuthStore.setState({ user: null });

const stored = new Map<string, string>();
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
};

// Who was signed in when each save went out, and for which composite.
let sent: { user: string | undefined; id: number; answer: () => void; fail: () => void }[];
const qc = new QueryClient();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  vi.stubGlobal("localStorage", storage);
  stored.clear();
  signOut();
  compositeAutosaver.reset();
  sent = [];
  vi.mocked(apiSaveTransform).mockReset();
  vi.mocked(apiSaveTransform).mockImplementation(
    (id) =>
      new Promise((resolve, reject) => {
        sent.push({
          user: useAuthStore.getState().user?.id,
          id,
          answer: () => resolve({ transform_id: id } as Awaited<ReturnType<typeof apiSaveTransform>>),
          fail: () => reject(new Error("offline")),
        });
      }),
  );
  signIn("a");
  startCreatorSaving(qc);
});

// An open composite with an edited graph and an edited name.
function editComposite(id: number) {
  useCreatorStore.setState({ selectedTransformId: id });
  canvas().beginEditingCompositeGraph(id, undefined, new Map());
  creator().beginEditingTransformMetadata(id, "name", "");
  creator().updateEditingTransformMetadata({ name: "renamed" });
  canvas().addIoNode("input", { x: 0, y: 0 });
}

async function expectOnlyTheNextUsersEditIsSent(before: number) {
  await pass(MAX_MS * 100);
  expect(sent).toHaveLength(before);
  expect(compositeAutosaver.hasUnsaved()).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  expect(hasUnsavedCreatorWork(qc)).toBe(false);

  signIn("b");
  editComposite(2);
  await pass(MAX_MS);
  expect(sent.slice(before).map((s) => [s.user, s.id])).toEqual([["b", 2]]);
  sent[before].answer();
  await pass(MAX_MS * 100);
  expect(sent).toHaveLength(before + 1);
}

describe("creator saving and the signed-in user", () => {
  it("drops an edit not sent yet", async () => {
    editComposite(1);
    signOut();
    await expectOnlyTheNextUsersEditIsSent(0);
    expect(canvas().editingGraph!.transformId).toBe(2);
  });

  it("drops a failed save and its retry", async () => {
    editComposite(1);
    await pass(MAX_MS);
    sent[0].fail();
    await pass(0);
    expect(compositeAutosaver.status(1)).toBe("failed");
    const before = sent.length;
    signOut();
    await expectOnlyTheNextUsersEditIsSent(before);
  });

  it.each(["answer", "fail"] as const)("ignores the %s of a save running at logout", async (end) => {
    editComposite(1);
    await pass(MAX_MS);
    expect(sent).toHaveLength(1);
    signOut();
    sent[0][end]();
    await expectOnlyTheNextUsersEditIsSent(1);
  });

  it.each(["answer", "fail"] as const)("is not disturbed by a late %s while the next user edits", async (end) => {
    editComposite(1);
    await pass(MAX_MS);
    signOut();
    signIn("b");
    editComposite(1);
    sent[0][end]();
    await pass(MAX_MS);
    expect(sent.map((s) => s.user)).toEqual(["a", "b"]);
    expect(compositeAutosaver.status(1)).toBe("saving");
  });

  it("does not run a Publish that was waiting for a save at logout", async () => {
    editComposite(1);
    await pass(MAX_MS);
    const publish = vi.fn(async () => "published");
    const outcome = compositeAutosaver.saveThen(1, publish).catch(() => "dropped");
    signOut();
    signIn("b");
    sent[0].answer();
    await pass(0);
    expect(await outcome).toBe("dropped");
    expect(publish).not.toHaveBeenCalled();
  });

  it("saves again after a drop that threw", async () => {
    editComposite(1);
    const { clear } = useTransformDraftStore.getState();
    useTransformDraftStore.setState({
      clear: () => {
        throw new Error("boom");
      },
    });
    expect(signOut).toThrow("boom");
    useTransformDraftStore.setState({ clear });
    signIn("b");
    editComposite(2);
    await pass(MAX_MS);
    expect(sent.map((s) => [s.user, s.id])).toEqual([["b", 2]]);
  });

  it("keeps a primitive's unsaved source for the same user", async () => {
    useCreatorStore.setState({ selectedTransformId: 3 });
    creator().beginEditingTransformSource(3, "saved");
    creator().updateEditingTransformSource("unsaved");
    // Before the debounced backup has been written.
    signOut();
    await pass(MAX_MS);
    signIn("b");
    expect(restoreOffer(storage, "b", 3, "saved")).toBeNull();
    signOut();
    signIn("a");
    expect(restoreOffer(storage, "a", 3, "saved")?.backup.source).toBe("unsaved");
  });
});
