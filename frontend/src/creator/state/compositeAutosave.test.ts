import { beforeEach, describe, expect, it, vi } from "vitest";
import { compositeAutosaver } from "./compositeAutosave";
import { useCompositeCanvasStore } from "./CompositeCanvasStore";
import { isMetadataDirty, useCreatorStore } from "./CreatorStore";
import { IDLE_MS, MAX_MS } from "@/creator/domain/draftAutosaver";
import { apiSaveTransform, type SaveDraftParams } from "@/creator/api/TransformDraftsService";

vi.mock("@/creator/api/TransformDraftsService", () => ({
  apiSaveTransform: vi.fn(),
}));

const canvas = () => useCompositeCanvasStore.getState();
const creator = () => useCreatorStore.getState();
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let sent: { id: number; params: SaveDraftParams; done: () => Promise<unknown> }[];

const open = (id: number) => {
  useCreatorStore.setState({ selectedTransformId: id });
  canvas().beginEditingCompositeGraph(id, undefined, new Map());
};
const addInput = () => canvas().addIoNode("input", { x: 0, y: 0 });
const graphOf = (params: SaveDraftParams) => ("graph_definition" in params ? params.graph_definition : null)!;

beforeEach(() => {
  vi.useFakeTimers();
  compositeAutosaver.reset();
  canvas().reset();
  useCreatorStore.setState({ selectedTransformId: null, editingTransformMetadata: null, editingTransformSource: null });
  sent = [];
  vi.mocked(apiSaveTransform).mockImplementation(
    (id, params) =>
      new Promise((resolve) => {
        const done = () => {
          resolve({ transform_id: id } as Awaited<ReturnType<typeof apiSaveTransform>>);
          return pass(0);
        };
        sent.push({ id, params, done });
      }),
  );
});

describe("composite autosave wiring", () => {
  it("saves a change and marks exactly that revision saved, leaving canvas and history alone", async () => {
    open(1);
    await pass(MAX_MS);
    expect(sent).toHaveLength(0);
    addInput();
    await pass(IDLE_MS);
    expect(Object.keys(sent[0].params)).toEqual(["graph_definition"]);
    const { nodes } = canvas().editingGraph!;
    await sent[0].done();
    expect(canvas().isDirty()).toBe(false);
    expect(canvas().editingGraph!.nodes).toBe(nodes);
    expect(canvas().history.past).toHaveLength(1);
  });

  it("does not send on selection, and sends an undo like any change", async () => {
    open(1);
    addInput();
    await pass(IDLE_MS);
    await sent[0].done();
    canvas().selectNode(1);
    canvas().setFlowSelected([{ id: 1, selected: true }], []);
    await pass(MAX_MS);
    expect(sent).toHaveLength(1);
    canvas().undo();
    await pass(IDLE_MS);
    expect(graphOf(sent[1].params).nodes).toEqual([]);
  });

  it("does not send during a drag or a held arrow key", async () => {
    open(1);
    addInput();
    await pass(IDLE_MS);
    await sent[0].done();
    canvas().moveNodes([{ nodeId: 1, position: { x: 5, y: 0 } }], true);
    await pass(MAX_MS * 2);
    expect(sent).toHaveLength(1);
    canvas().endDrag();
    await pass(0);
    expect(sent).toHaveLength(2);
    await sent[1].done();

    canvas().holdArrowKey(false);
    canvas().moveNodes([{ nodeId: 1, position: { x: 9, y: 0 } }], false);
    await pass(MAX_MS * 2);
    expect(sent).toHaveLength(2);
    canvas().releaseArrowKey();
    await pass(0);
    expect(sent).toHaveLength(3);
  });

  it("saves at once when another transform is selected, and reopens unsaved while that runs", async () => {
    open(1);
    addInput();
    creator().requestSelectTransform(2);
    await pass(0);
    expect(creator().pendingTransformAction).toBeNull();
    expect(sent.map((s) => s.id)).toEqual([1]);

    // Reopened before the response: the pending content, marked unsaved.
    const pending = compositeAutosaver.unsaved(1)!;
    useCreatorStore.setState({ selectedTransformId: 1 });
    canvas().beginEditingCompositeGraph(1, pending.graph_definition, new Map(), pending.revision);
    expect(canvas().isDirty()).toBe(true);
    expect(canvas().editingGraph!.nodes.size).toBe(1);
    await sent[0].done();
    expect(canvas().isDirty()).toBe(false);
    await pass(MAX_MS);
    expect(sent).toHaveLength(1);
  });

  it("autosaves the name with the graph and keeps a later edit unsaved", async () => {
    open(1);
    creator().beginEditingTransformMetadata(1, "a", "");
    creator().updateEditingTransformMetadata({ name: "ab" });
    await pass(IDLE_MS);
    expect(sent[0].params).toMatchObject({ name: "ab", description: "" });
    creator().updateEditingTransformMetadata({ name: "a" });
    await sent[0].done();
    await pass(IDLE_MS);
    expect(sent[1].params).toMatchObject({ name: "a" });
    await sent[1].done();
    expect(isMetadataDirty(creator().editingTransformMetadata)).toBe(false);
  });

  it("never sends a blank name, and does not keep saving because of one", async () => {
    open(1);
    creator().beginEditingTransformMetadata(1, "a", "");
    creator().updateEditingTransformMetadata({ name: " " });
    await pass(MAX_MS);
    expect(sent).toHaveLength(0);
    creator().updateEditingTransformMetadata({ description: "d" });
    await pass(IDLE_MS);
    expect(sent[0].params).not.toHaveProperty("name");
    expect(sent[0].params).toMatchObject({ description: "d" });
    await sent[0].done();
    canvas().selectNode(1);
    await pass(MAX_MS);
    expect(sent).toHaveLength(1);
  });
});
