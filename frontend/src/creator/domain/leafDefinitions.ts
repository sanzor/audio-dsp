import { parseTransformMetadata } from "@/shared/catalog/TransformService";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { TransformDraftDefinition } from "./TransformDraftDefinition";

// A composite may use any saved primitive draft the caller can use as a leaf
// (see agents/transforms.md and decision 0014). Their definitions come from the draft's saved
// metadata_json and live only in the Creator -- never written into the
// shared catalog store, which the Editor reads.

/** Definitions for drafts usable as leaves: primitive with a saved build. */
export function draftLeafDefinitions(
  drafts: Iterable<TransformDraftDefinition>
): Map<number, TransformDefinition> {
  const result = new Map<number, TransformDefinition>();
  for (const d of drafts) {
    if (d.kind !== "primitive" || !d.has_binary || !d.metadata_json) continue;
    const { ports, params } = parseTransformMetadata(d.metadata_json);
    result.set(d.transform_id, {
      transform_id: d.transform_id,
      name: d.name ?? "",
      description: d.description ?? undefined,
      kind: "primitive",
      ports,
      params,
    });
  }
  return result;
}

/** Published definitions overlaid by draft definitions (draft wins for own ids). */
export function mergeLeafDefinitions(
  published: Map<number, TransformDefinition>,
  draftDefs: Map<number, TransformDefinition>
): Map<number, TransformDefinition> {
  if (draftDefs.size === 0) return published;
  const merged = new Map(published);
  for (const [id, def] of draftDefs) merged.set(id, def);
  return merged;
}

/** Which leaves' binaries come from the draft endpoint vs the published one. */
export function splitBinarySources(
  transformIds: number[],
  draftDefs: Map<number, TransformDefinition>
): { draftIds: number[]; publishedIds: number[] } {
  const distinct = [...new Set(transformIds)];
  return {
    draftIds: distinct.filter((id) => draftDefs.has(id)),
    publishedIds: distinct.filter((id) => !draftDefs.has(id)),
  };
}
