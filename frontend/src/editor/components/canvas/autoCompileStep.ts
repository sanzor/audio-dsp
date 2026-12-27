import type { Edge, Node } from "reactflow";
import type { Graph } from "@/editor/domain/Graph/Graph";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import { hasUnresolvedEdgePorts } from "./canvas-connections";

interface AutoCompileInput {
  graphId: number | undefined;
  // The graph the canvas nodes/edges were last loaded from.
  canvasGraphId: number | null;
  graph: Graph | undefined;
  nodes: Node[];
  edges: Edge[];
  definitions: ReadonlyMap<number, TransformDefinition>;
}

// Whether a newly shown graph can be compiled from the canvas yet. "nothing":
// it has no transforms, so there is nothing to compile.
export function autoCompileStep({
  graphId, canvasGraphId, graph, nodes, edges, definitions,
}: AutoCompileInput): "wait" | "nothing" | "compile" {
  // For a render after a switch the canvas still holds the previous graph. Node
  // ids are only unique within a graph, so identity can't be told from them.
  if (!graph || graph.id !== graphId || canvasGraphId !== graphId) return "wait";

  const saved = new Set(graph.nodes.filter((n) => n.nodeType === "default").map((n) => String(n.id)));
  const transformNodes = nodes.filter((n) => n.data.nodeType === "default" && n.data.transformId != null);
  if (transformNodes.length === 0) return saved.size === 0 ? "nothing" : "wait";
  if (!transformNodes.every((n) => definitions.has(n.data.transformId as number))) return "wait";
  // Legacy edges (no port yet) get their port from the canvas first.
  if (hasUnresolvedEdgePorts(nodes, edges)) return "wait";
  // `nodes` lags `graph` by a render after a save: only compile once the canvas
  // holds exactly this graph's transform nodes.
  if (transformNodes.length !== saved.size || !transformNodes.every((n) => saved.has(n.id))) return "wait";
  return "compile";
}
