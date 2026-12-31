import { describe, expect, it, vi } from "vitest";
import type { Node } from "reactflow";
import type { TransformDefinitions } from "@/shared/worklet/GraphCompiler";
import { applyNodeParams, applyRestoredParams } from "./applyNodeParams";

const node: Node = { id: "3", position: { x: 0, y: 0 }, data: { nodeId: 3, transformId: 7, params: { gain: 1 } } };
const definitions = new Map([
  [7, { params: [{ name: "gain", param_order: 0, default_value: 1 }] }],
]) as unknown as TransformDefinitions;

function apply(runningGraphHasNode: boolean) {
  const setNodes = vi.fn();
  const updateRunningParams = vi.fn(() => runningGraphHasNode);
  const compileNow = vi.fn();
  applyNodeParams({
    nodes: [node],
    nodeId: 3,
    params: { gain: 2 },
    definitions,
    setNodes,
    updateRunningParams,
    compileNow,
  });
  return { setNodes, updateRunningParams, compileNow };
}

describe("applyNodeParams", () => {
  it("updates the canvas and the running graph without recompiling", () => {
    const { setNodes, updateRunningParams, compileNow } = apply(true);

    expect(setNodes.mock.calls[0][0][0].data.params).toEqual({ gain: 2 });
    expect(updateRunningParams).toHaveBeenCalledWith(3, [2]);
    expect(compileNow).not.toHaveBeenCalled();
  });

  it("compiles the edited nodes when the running graph does not have the node", () => {
    const { compileNow } = apply(false);

    expect(compileNow.mock.calls[0][0][0].data.params).toEqual({ gain: 2 });
  });
});

describe("applyRestoredParams", () => {
  const withGain = (gain: number, x = 0): Node => ({ ...node, position: { x, y: 0 }, data: { ...node.data, params: { gain } } });

  function restore(previous: Node[], next: Node[], runningGraphHasNode: boolean) {
    const updateRunningParams = vi.fn(() => runningGraphHasNode);
    const compileNow = vi.fn();
    applyRestoredParams({
      previous: { nodes: previous, edges: [] },
      next: { nodes: next, edges: [] },
      definitions,
      updateRunningParams,
      compileNow,
    });
    return { updateRunningParams, compileNow };
  }

  it("sends changed params to the running graph", () => {
    const { updateRunningParams, compileNow } = restore([withGain(2)], [withGain(1)], true);

    expect(updateRunningParams).toHaveBeenCalledWith(3, [1]);
    expect(compileNow).not.toHaveBeenCalled();
  });

  it("compiles when the running graph does not have the node", () => {
    expect(restore([withGain(2)], [withGain(1)], false).compileNow).toHaveBeenCalledTimes(1);
  });

  it("neither sends nor compiles for a structural step", () => {
    expect(restore([withGain(1)], [withGain(1, 40)], false).updateRunningParams).not.toHaveBeenCalled();
    expect(restore([], [withGain(1)], false).compileNow).not.toHaveBeenCalled();
  });
});
