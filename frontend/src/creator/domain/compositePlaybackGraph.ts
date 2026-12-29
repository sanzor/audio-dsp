import type { CompositeEdge } from "@/shared/domain/Transform/CompositeGraphDefinition";
import {
  process as compileGraphInput,
  inputPortCountOf,
  inputPortIndexByName,
  type CompileResult,
  type GraphInput,
  type TransformDefinitions,
} from "@/shared/worklet/GraphCompiler";
import { seedParamValues, sortedByParamOrder } from "./primitiveParams";

export type CompositePlaybackNode =
  | { node_id: number; node_kind: "leaf"; transform_id: number }
  | { node_id: number; node_kind: "input" | "output" };

/**
 * Compiles the canvas graph for Try it, routing audio only where it is wired:
 * a leaf port gets the raw input only if an Input node feeds it, and a leaf is
 * audible only if it feeds an Output node and is itself reachable from an
 * Input. `nodes` are the enabled nodes; edges touching others are ignored.
 * (A direct Input -> Output wire has no leaf, so it can't be expressed.)
 * `paramValues` holds per-node values in param_order that replace the defaults.
 */
export function compileCompositePlaybackGraph(
  nodes: CompositePlaybackNode[],
  edges: CompositeEdge[],
  definitions: TransformDefinitions,
  paramValues: ReadonlyMap<number, number[]> = new Map(),
): CompileResult {
  const leaves = new Map<number, number>(); // node_id -> transform_id
  const inputIds = new Set<number>();
  const outputIds = new Set<number>();
  for (const n of nodes) {
    if (n.node_kind === "leaf") leaves.set(n.node_id, n.transform_id);
    else (n.node_kind === "input" ? inputIds : outputIds).add(n.node_id);
  }

  const portIndex = (e: CompositeEdge) => inputPortIndexByName(definitions, leaves.get(e.to_node_id)!, e.to_port);
  const rawPorts = new Map<number, number[]>();
  const feedsOutput = new Set<number>();
  const leafEdges: CompositeEdge[] = [];
  for (const e of edges) {
    const fromLeaf = leaves.has(e.from_node_id);
    const toLeaf = leaves.has(e.to_node_id);
    if (fromLeaf && toLeaf) leafEdges.push(e);
    else if (inputIds.has(e.from_node_id) && toLeaf) {
      rawPorts.set(e.to_node_id, [...(rawPorts.get(e.to_node_id) ?? []), portIndex(e)]);
    } else if (fromLeaf && outputIds.has(e.to_node_id)) feedsOutput.add(e.from_node_id);
  }

  const reachedFromInput = new Set(rawPorts.keys());
  const queue = [...reachedFromInput];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const e of leafEdges) {
      if (e.from_node_id !== current || reachedFromInput.has(e.to_node_id)) continue;
      reachedFromInput.add(e.to_node_id);
      queue.push(e.to_node_id);
    }
  }

  const graphInput: GraphInput = {
    nodes: new Map(
      [...leaves].map(([nodeId, transformId]) => {
        const defined = definitions.get(transformId)?.params ?? [];
        const values = seedParamValues(defined, paramValues.get(nodeId));
        const params = Object.fromEntries(sortedByParamOrder(defined).map((p, i) => [p.name, values[i]]));
        return [
          nodeId,
          {
            id: nodeId,
            transformId,
            params,
            inputPortCount: inputPortCountOf(definitions, transformId),
            rawInputPortIndexes: rawPorts.get(nodeId) ?? [],
          },
        ];
      }),
    ),
    edges: new Map(
      leafEdges.map((e, i) => [
        i,
        { id: i, fromNodeId: e.from_node_id, toNodeId: e.to_node_id, toPortIndex: portIndex(e) },
      ]),
    ),
  };

  const result = compileGraphInput(graphInput, definitions);
  if (!result.ok) return result;
  // The shared compiler treats every leaf without a downstream leaf as audible;
  // here only the Output wiring decides.
  return {
    ok: true,
    graph: {
      ...result.graph,
      executionOrder: result.graph.executionOrder.map((n) => ({
        ...n,
        writesToOutput: feedsOutput.has(n.nodeId) && reachedFromInput.has(n.nodeId),
      })),
    },
  };
}
