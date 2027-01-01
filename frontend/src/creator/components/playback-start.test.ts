// The Play hooks fetch binaries before starting playback; a Stop, a newer Play
// or a transform switch during that fetch must not start it.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ fetches: [] as ((bytes: Uint8Array) => void)[] }));

vi.mock("@/creator/api/SourceService", () => ({ apiGetSourceAudio: vi.fn(), apiAddSourceMulti: vi.fn() }));
vi.mock("@/creator/api/TransformDraftsService", () => ({
  apiGetPrimitiveDraftBinary: () => new Promise<Uint8Array>((resolve) => fake.fetches.push(resolve)),
}));
vi.mock("@/creator/api/transform-drafts/queries", () => ({
  useGetTransformDraft: () => ({ data: { kind: "primitive", has_binary: true, metadata_json: "", source_code: "s" } }),
  useTransformAccess: () => "owner",
}));
vi.mock("@/shared/catalog/TransformService", () => ({
  parseTransformMetadata: () => ({ params: [] }),
  apiGetTransformBinaries: vi.fn(),
}));
vi.mock("@/creator/state/CompositeCanvasStore", () => {
  const editingGraph = {
    nodes: new Map([[1, { node_id: 1, node_kind: "leaf", transform_id: 7 }]]),
    edges: new Map(),
    disabledNodes: new Set(),
  };
  return { useCompositeCanvasStore: (select: (s: unknown) => unknown) => select({ editingGraph }) };
});
vi.mock("./composite/useLeafDefinitions", () => ({
  useLeafDefinitions: () => new Map([[7, { params: [] }]]),
  useDraftLeafDefinitions: () => new Map([[7, {}]]),
}));
vi.mock("@/creator/domain/leafDefinitions", () => ({
  splitBinarySources: () => ({ draftIds: [7], publishedIds: [] }),
}));
vi.mock("@/creator/domain/compositePlaybackGraph", () => ({
  compileCompositePlaybackGraph: () => ({
    ok: true,
    graph: { executionOrder: [], bufferCount: 0, feedbackBufferIndices: [] },
  }),
}));

import { useCreatorPlaybackStore } from "@/creator/state/CreatorPlaybackStore";
import { useCreatorStore } from "@/creator/state/CreatorStore";
import { usePrimitivePlaybackControls } from "./primitive-playback-controls";
import { useCompositePlaybackControls } from "./composite/composite-playback-controls";

const play = vi.fn(async () => {});
const original = useCreatorPlaybackStore.getState().play;
const setPlay = (fn: typeof original) => {
  // A server render reads the initial state, later calls read the current one.
  useCreatorPlaybackStore.getInitialState().play = fn;
  useCreatorPlaybackStore.setState({ play: fn });
};

function renderHook<T>(hook: () => T): T {
  let result!: T;
  renderToString(
    createElement(() => {
      result = hook();
      return null;
    }),
  );
  return result;
}

const select = (id: number) => useCreatorStore.setState({ selectedTransformId: id });
const answer = async (index: number) => {
  fake.fetches[index](new Uint8Array([index]));
  await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  fake.fetches.length = 0;
  play.mockClear();
  setPlay(play);
  select(1);
});

afterEach(() => setPlay(original));

describe.each([
  ["primitive", () => usePrimitivePlaybackControls(1)],
  ["composite", () => useCompositePlaybackControls(1)],
])("%s Play", (_kind, hook) => {
  const press = () => void renderHook(hook).togglePlayback();

  it("starts once the binary arrives", async () => {
    press();
    await answer(0);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("does not start after Stop", async () => {
    press();
    useCreatorPlaybackStore.getState().stop();
    await answer(0);
    expect(play).not.toHaveBeenCalled();
  });

  it("starts only the newest of two Plays, whatever order the fetches end in", async () => {
    press();
    press();
    await answer(1);
    await answer(0);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("does not start after switching transform", async () => {
    press();
    select(2);
    await answer(0);
    expect(play).not.toHaveBeenCalled();
  });
});
