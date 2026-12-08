import { buildRuntimeGraph } from "./buildRuntimeGraph"
import { compileGraph } from "./compile-graph/compileGraph"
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
  const validated = validateGraph(runtimeGraph)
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
  const compiled = compileResult.graph

  const nodeTransformMap = new Map(
    Array.from(validated.value.graph.nodes.entries(), ([nodeId, node]) => [nodeId, node.transformId])
  )
  const resolved = resolveBinaries({ nodeTransformMap, binaryTransformsMap: binaries })
  if (!resolved) return { ok: false, reason: "missing_binaries", detail: "Some binaries could not be resolved.", transformIds: validated.value.transformIds }

  return {
    ok: true,
    descriptor: { compiledGraph: compiled, resolved_binaries: resolved.binaries, graphId: graphId ?? null },
    transformIds: validated.value.transformIds,
  }
}
