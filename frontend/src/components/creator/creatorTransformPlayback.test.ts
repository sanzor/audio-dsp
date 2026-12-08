import { describe, it, expect, vi } from "vitest";
import { WorkletMessageSender } from "@/audio/transport/WorkletMessageSender";
import { buildPrimitivePlaybackGraph, sendGraphAndAwaitReady } from "./creatorTransformPlayback";

function setup() {
  const port = { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null };
  const sender = new WorkletMessageSender(port as unknown as MessagePort);
  const reply = (data: unknown) => port.onmessage?.({ data });
  const start = () => sendGraphAndAwaitReady(sender, buildPrimitivePlaybackGraph([]), {});
  return { sender, reply, start };
}

describe("sendGraphAndAwaitReady", () => {
  it("resolves on matching GRAPH_READY and ignores stale loadIds", async () => {
    const { reply, start } = setup();
    const { loadId, ready } = start();
    const settled = vi.fn();
    void ready.then(settled, settled);
    reply({ type: "GRAPH_READY", loadId: loadId + 99, failedNodes: [] });
    reply({ type: "MODULE_ERROR", loadId: loadId + 99, transformId: 1, error: "stale" });
    reply({ type: "GRAPH_LOAD_FAILED", loadId: loadId + 99, error: "stale" });
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    reply({ type: "GRAPH_READY", loadId, failedNodes: [] });
    await expect(ready).resolves.toBeUndefined();
  });

  it("rejects when the matching GRAPH_READY lists failed nodes", async () => {
    const { reply, start } = setup();
    const { loadId, ready } = start();
    reply({ type: "GRAPH_READY", loadId, failedNodes: [{ nodeIndex: 0, transformId: 7, error: "bad wasm" }] });
    await expect(ready).rejects.toThrow(/7.*bad wasm/);
  });

  it("rejects on matching GRAPH_LOAD_FAILED", async () => {
    const { reply, start } = setup();
    const { loadId, ready } = start();
    reply({ type: "GRAPH_LOAD_FAILED", loadId, error: "load blew up" });
    await expect(ready).rejects.toThrow("load blew up");
  });

  it("removes its listeners once settled", async () => {
    const { sender, reply, start } = setup();
    const { loadId, ready } = start();
    reply({ type: "GRAPH_READY", loadId, failedNodes: [] });
    await ready;
    const handlers = (sender as unknown as { handlers: Map<string, Set<unknown>> }).handlers;
    expect(handlers.get("GRAPH_READY")?.size ?? 0).toBe(0);
    expect(handlers.get("GRAPH_LOAD_FAILED")?.size ?? 0).toBe(0);
  });
});
