import { buildRuntimeGraph } from "./buildRuntimeGraph"
import { compileGraph } from "./compile-graph/compileGraph"
import { applyCompositeAudibility, expandComposites } from "./expandComposites"
import { resolveBinaries } from "./resolve-binaries/resolveBinaries"
import type { CompiledGraphResult } from "./compile-graph/compileGraph"
import type { PipelineErrorResult } from "./pipelineErrorResult"
import { validateGraph } from "./validateRuntimeGraph"
import { errorResult } from "./pipelineErrorResult"
import type { RunPipelineParams } from "./RunPipelineParams"


export interface CompileOkResult {
  ok: true;
  descriptor: CompiledGraphResult;
  transformIds: number[];
}


export type CompileGraphResult =
  | CompileOkResult
  | PipelineErrorResult;

  
export function runPipeline(
  { graphParams: { graphId, nodes, edges }, binaries, definitions }: RunPipelineParams,
): CompileGraphResult {
  const runtimeGraph = buildRuntimeGraph(graphId, nodes, edges)
  const expanded = runtimeGraph && expandComposites(runtimeGraph, definitions)
  if (expanded && !expanded.ok) {
    const ids = [...new Set([...runtimeGraph!.nodes.values()].map((n) => n.transformId))]
    return errorResult(expanded.reason === "missing_definitions" ? "missing_definitions" : "compile_failed", expanded.detail, ids)
  }
  const validated = validateGraph(expanded?.graph ?? null)
  if (!validated.ok) return validated

  const compileResult = compileGraph(validated.value.graph, definitions)
  if (!compileResult.ok) {
    const { transformIds } = validated.value
    if (compileResult.reason === "empty_graph") return errorResult("empty_graph", "No transform nodes.", transformIds)
    return errorResult(
      compileResult.reason === "missing_definitions" ? "missing_definitions" : "compile_failed",
      compileResult.detail,
      transformIds,
    )
  }
  const compiled = expanded ? applyCompositeAudibility(compileResult.graph, expanded.expansion) : compileResult.graph

  const nodeTransformMap = new Map(
    Array.from(validated.value.graph.nodes.entries(), ([nodeId, node]) => [nodeId, node.transformId])
  )
  // An empty binary fails in the worklet and leaves the node silent.
  const empty = validated.value.transformIds.find((id) => binaries.get(id)?.length === 0)
  if (empty != null) {
    const name = definitions.get(empty)?.name ?? empty
    return errorResult("binary_load_failed", `Transform "${name}" has an empty binary.`, validated.value.transformIds)
  }
  const resolved = resolveBinaries({ nodeTransformMap, binaryTransformsMap: binaries })
  if (!resolved) return { ok: false, reason: "missing_binaries", detail: "Some binaries could not be resolved.", transformIds: validated.value.transformIds }

  return {
    ok: true,
    descriptor: { compiledGraph: compiled, resolved_binaries: resolved.binaries, graphId: graphId ?? null },
    transformIds: validated.value.transformIds,
  }
}
