import { compileActiveGraph, type CompileResult } from "@/audio/pipeline/GraphCompiler";
import type { ActiveGraph } from "@/Stores/ActiveGraphState";
import type { CompiledGraph } from "./compiledGraph";

export interface CompiledGraphResult {
  compiledGraph: CompiledGraph;
  resolved_binaries: Record<number, Uint8Array>;
  // The editor graph this was compiled from. Only a compiled graph whose id
  // matches the current selection may be sent to the worklet (a stale one
  // would run the previous region's effects on the new region's audio).
  graphId?: number | null;
}

export function compileGraph(graph: ActiveGraph): CompileResult {
  try {
    return compileActiveGraph(graph)
  } catch (error) {
    return { ok: false, reason: "invalid_graph", detail: `Compile failed: ${String(error)}` }
  }
}
