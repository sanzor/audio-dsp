import type { Node } from "reactflow";
import { orderedParamsForTransform, type TransformDefinitions } from "@/shared/worklet/GraphCompiler";

interface ApplyNodeParamsInput {
  nodes: Node[];
  nodeId: number;
  params: Record<string, number>;
  definitions: TransformDefinitions;
  setNodes: (nodes: Node[]) => void;
  updateRunningParams: (nodeId: number, params: number[]) => boolean;
  compileNow: (nodesOverride?: Node[]) => unknown;
}

// Applies a node's params to the canvas and the audio. Nothing is persisted:
// that is Save's job.
export function applyNodeParams({
  nodes,
  nodeId,
  params,
  definitions,
  setNodes,
  updateRunningParams,
  compileNow,
}: ApplyNodeParamsInput): void {
  const target = nodes.find((node) => (node.data.nodeId as number | undefined) === nodeId);
  const updatedNodes = nodes.map((node) => (node === target ? { ...node, data: { ...node.data, params } } : node));
  setNodes(updatedNodes);

  // A params-only change goes straight to the running graph (no reload, no dry
  // gap, effect state kept). Without a running graph that knows the node, compile.
  const transformId = target?.data.transformId as number | null | undefined;
  const appliedLive =
    transformId != null &&
    definitions.has(transformId) &&
    updateRunningParams(nodeId, orderedParamsForTransform(definitions, transformId, params));
  if (!appliedLive) compileNow(updatedNodes);
}
