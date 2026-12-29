import { describe, expect, it, vi } from "vitest";
import type { Node } from "reactflow";
import type { TransformDefinitions } from "@/shared/worklet/GraphCompiler";
import { applyNodeParams } from "./applyNodeParams";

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
