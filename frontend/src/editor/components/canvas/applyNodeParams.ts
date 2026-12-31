import type { Node } from "reactflow";
import { orderedParamsForTransform, type TransformDefinitions } from "@/shared/worklet/GraphCompiler";
import type { GraphSnapshot } from "./graphHistory";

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

interface ApplyRestoredParamsInput {
  previous: GraphSnapshot;
  next: GraphSnapshot;
  definitions: TransformDefinitions;
  updateRunningParams: (nodeId: number, params: number[]) => boolean;
  compileNow: (nodesOverride?: Node[]) => unknown;
}

const structureKey = ({ nodes, edges }: GraphSnapshot) =>
  JSON.stringify([
    nodes.map((n) => [n.id, n.position.x, n.position.y]).sort(),
    edges.map((e) => [e.source, e.target, e.sourceHandle ?? null, e.targetHandle ?? null]).map((e) => JSON.stringify(e)).sort(),
  ]);

// The same for params that an undo or redo changed. A step that also changed
// the graph itself is not compiled, as no other structural edit is.
export function applyRestoredParams({
  previous,
  next,
  definitions,
  updateRunningParams,
  compileNow,
}: ApplyRestoredParamsInput): void {
  const before = new Map(previous.nodes.map((node) => [node.id, node]));
  let missed = false;
  for (const node of next.nodes) {
    const old = before.get(node.id);
    const transformId = node.data.transformId as number | null | undefined;
    if (!old || transformId == null) continue;
    const ordered = (source: Node) =>
      orderedParamsForTransform(definitions, transformId, (source.data.params as Record<string, number> | undefined) ?? {});
    const params = ordered(node);
    if (JSON.stringify(params) === JSON.stringify(ordered(old))) continue;
    if (!definitions.has(transformId) || !updateRunningParams(node.data.nodeId as number, params)) missed = true;
  }
  if (missed && structureKey(previous) === structureKey(next)) compileNow(next.nodes);
}
