import { parseTransformMetadata } from "@/shared/catalog/TransformService";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import type { TransformDraftDefinition } from "./TransformDraftDefinition";

// A composite leaf resolves to the published transform whenever one exists,
// whoever owns it; a published transform is a different object from its draft.
// Only a never-published transform is used from its saved draft (see
// agents/transforms.md). Draft definitions come from the draft's saved
// metadata_json and live only in the Creator -- never written into the
// shared catalog store, which the Editor reads.

/**
 * Definitions for drafts usable as leaves: never-published primitive with a
 * saved build. Empty while the published ids are unknown, so a draft can never
 * stand in for a published transform.
 */
export function draftLeafDefinitions(
  drafts: Iterable<TransformDraftDefinition>,
  publishedIds: ReadonlySet<number> | undefined
): Map<number, TransformDefinition> {
  const result = new Map<number, TransformDefinition>();
  if (!publishedIds) return result;
  for (const d of drafts) {
    if (publishedIds.has(d.transform_id)) continue;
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

/** Published definitions plus the never-published drafts' definitions. */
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
