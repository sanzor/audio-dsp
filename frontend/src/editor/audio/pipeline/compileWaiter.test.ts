import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Edge, Node } from "reactflow";
import { CompileWaiter, COMPILE_WAIT_TIMEOUT_MS, type CompileWaitState } from "./compileWaiter";
import { runPipeline, type CompileGraphResult } from "./runPipeline";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";

const definition = (id: number) => ({
  transform_id: id,
  name: `t${id}`,
  params: [],
  ports: [
    { port_id: 0, name: "in", direction: "input", port_order: 0, kind: "program", cardinality: "single" },
    { port_id: 1, name: "out", direction: "output", port_order: 0, kind: "program", cardinality: "single" },
  ],
}) as unknown as TransformDefinition;

const source: Node = { id: "1", position: { x: 0, y: 0 }, data: { nodeType: "source" } };
const transform = (transformId: number): Node => ({
  id: "2", position: { x: 0, y: 0 }, data: { nodeType: "default", transformId, params: {} },
});
const wire: Edge = { id: "3", source: "1", target: "2", targetHandle: "in-0" };

// The canvas, what has been downloaded, and the waiter wired to both.
function harness() {
  const canvas = { graphId: 5, nodes: [source, transform(7)], edges: [wire] };
  const definitions = new Map([[7, definition(7)], [8, definition(8)]]);
  const binaries = new Map<number, Uint8Array>();
  const applied: CompileGraphResult[] = [];
  const states: CompileWaitState[] = [];
  const onCancel = vi.fn();
  const retry = vi.fn();
  const waiter = new CompileWaiter<Node[]>({
    attempt: (nodes) =>
      runPipeline({
        graphParams: { graphId: canvas.graphId, nodes: nodes ?? canvas.nodes, edges: canvas.edges },
        binaries,
        definitions,
      }),
    apply: (result) => applied.push(result),
    onCancel,
    onChange: (state) => states.push(state),
    retry,
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  });
  const ready = () => canvas.nodes.every((n) => n.data.transformId == null || binaries.has(n.data.transformId));
  const update = (failure: { message: string; at: number } | null = null) =>
    waiter.update({ ready: ready(), failure });
  const arrive = (transformId: number) => {
    binaries.set(transformId, new Uint8Array([transformId]));
    update();
  };
  const state = () => states[states.length - 1];
  const compiled = () => applied.filter((r) => r.ok);
  return { canvas, definitions, binaries, applied, onCancel, retry, waiter, update, arrive, state, compiled };
}

beforeEach(() => vi.useFakeTimers({ now: 1000 }));
afterEach(() => vi.useRealTimers());

describe("CompileWaiter", () => {
  it("compiles at once when everything is there", () => {
    const h = harness();
    h.binaries.set(7, new Uint8Array([7]));

    expect(h.waiter.request().ok).toBe(true);
    expect(h.state()).toMatchObject({ waiting: false, result: { ok: true } });
    expect(h.retry).not.toHaveBeenCalled();
  });

  it("waits for a binary, then compiles by itself", () => {
    const h = harness();

    h.waiter.request();
    expect(h.state()).toEqual({ waiting: true, result: null });
    h.update();
    expect(h.compiled()).toHaveLength(0);

    h.arrive(7);
    expect(h.state()).toMatchObject({ waiting: false, result: { ok: true } });
    expect(h.compiled()).toHaveLength(1);
    // Nothing is left over: no second compile, no late time-out.
    h.update();
    vi.advanceTimersByTime(COMPILE_WAIT_TIMEOUT_MS);
    expect(h.applied).toHaveLength(2);
  });

  it("waits for a missing definition the same way", () => {
    const h = harness();
    h.definitions.delete(7);

    h.waiter.request();
    expect(h.state().waiting).toBe(true);

    h.definitions.set(7, definition(7));
    h.arrive(7);
    expect(h.state()).toMatchObject({ waiting: false, result: { ok: true } });
  });

  it("fails with the reason when the download fails", () => {
    const h = harness();
    h.waiter.request();

    h.update({ message: "503 unavailable", at: Date.now() + 5 });

    expect(h.state()).toMatchObject({
      waiting: false,
      result: { ok: false, detail: "Could not download a transform: 503 unavailable" },
    });
    // Given up: a late arrival compiles nothing.
    h.arrive(7);
    expect(h.compiled()).toHaveLength(0);
  });

  it("ignores a failure from before this compile, which is being retried", () => {
    const h = harness();
    h.waiter.request();

    h.update({ message: "old", at: Date.now() - 1 });

    expect(h.retry).toHaveBeenCalled();
    expect(h.state().waiting).toBe(true);
  });

  it("gives up after the time limit and says so", () => {
    const h = harness();
    h.waiter.request();

    vi.advanceTimersByTime(COMPILE_WAIT_TIMEOUT_MS - 1);
    expect(h.state().waiting).toBe(true);
    vi.advanceTimersByTime(1);

    expect(h.state()).toMatchObject({ waiting: false, result: { ok: false } });
    expect(h.applied.at(-1)).toMatchObject({ detail: expect.stringContaining("did not download within 30 seconds") });
  });

  it("drops the compile when another graph is selected", () => {
    const h = harness();
    h.waiter.request();

    h.waiter.cancel();
    h.canvas.graphId = 6;
    h.arrive(7);
    vi.advanceTimersByTime(COMPILE_WAIT_TIMEOUT_MS);

    expect(h.onCancel).toHaveBeenCalledOnce();
    expect(h.state()).toEqual({ waiting: false, result: null });
    expect(h.compiled()).toHaveLength(0);
  });

  it("compiles what is on the canvas when the download arrives, not what was there", () => {
    const h = harness();
    h.waiter.request();

    h.canvas.nodes = [source, transform(8)];
    h.arrive(7);
    expect(h.compiled()).toHaveLength(0);
    h.arrive(8);

    expect(h.compiled()).toMatchObject([{ transformIds: [8] }]);
  });

  it("keeps waiting through a half-made edit", () => {
    const h = harness();
    h.waiter.request();

    // Rewiring: the input is unconnected for a moment.
    h.canvas.edges = [];
    h.update();

    expect(h.state().waiting).toBe(true);
    h.canvas.edges = [wire];
    h.arrive(7);
    expect(h.compiled()).toHaveLength(1);
  });

  it("compiles nothing once the transforms are cleared from the canvas", () => {
    const h = harness();
    h.waiter.request();

    h.canvas.nodes = [source];
    h.canvas.edges = [];
    h.update();

    expect(h.onCancel).toHaveBeenCalledOnce();
    expect(h.state()).toEqual({ waiting: false, result: null });
  });

  it("lets a newer compile replace the waiting one, time limit included", () => {
    const h = harness();
    h.waiter.request();
    vi.advanceTimersByTime(COMPILE_WAIT_TIMEOUT_MS - 1);

    h.waiter.request();
    vi.advanceTimersByTime(COMPILE_WAIT_TIMEOUT_MS - 1);
    expect(h.state().waiting).toBe(true);

    h.arrive(7);
    expect(h.compiled()).toHaveLength(1);
  });

  it("does not compile by itself when nothing asked", () => {
    const h = harness();

    h.arrive(7);

    expect(h.applied).toHaveLength(0);
  });
});
