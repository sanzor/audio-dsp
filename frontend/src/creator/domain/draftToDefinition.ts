import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { CompositeGraphDefinition } from "@/shared/domain/Transform/CompositeGraphDefinition";
import { parseTransformMetadata } from "@/shared/catalog/TransformService";
import type { TransformDraftDefinition } from "./TransformDraftDefinition";

// The Creator's view of the selected (owned) transform: the DRAFT is the
// source of truth for kind/source/ports/params/graph, because a never-
// published draft has no published row (GET /transforms/{id} 404s).
function parseCompositeDraftGraph(metadataJson: string | null): CompositeGraphDefinition | undefined {
  if (!metadataJson) return undefined;
  try {
    const parsed = JSON.parse(metadataJson) as { nodes?: unknown; graph?: CompositeGraphDefinition };
    if (parsed.graph) return parsed.graph;
    return Array.isArray(parsed.nodes) ? (parsed as unknown as CompositeGraphDefinition) : undefined;
  } catch {
    return undefined;
  }
}

export function draftToDefinition(draft: TransformDraftDefinition): TransformDefinition {
  // A primitive draft's metadata_json is the compile-derived
  // {name, ports, params}; a composite draft's is the raw authored graph
  // ({nodes, edges}) itself — only a published composite wraps it under
  // `graph` alongside derived ports.
  const { ports, params, graph_definition: wrapped } =
    draft.kind === "primitive" ? parseTransformMetadata(draft.metadata_json) : { ports: [], params: [], graph_definition: undefined };
  const graph_definition = draft.kind === "composite" ? parseCompositeDraftGraph(draft.metadata_json) : wrapped;
  return {
    transform_id: draft.transform_id,
    name: draft.name || `Transform ${draft.transform_id}`,
    description: draft.description ?? undefined,
    kind: draft.kind,
    source_code: draft.source_code ?? undefined,
    graph_definition,
    ports,
    params,
  };
}
