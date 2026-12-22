import type { TransformDraftDefinition } from "./TransformDraftDefinition";

export interface PaletteItem {
  transform_id: number;
  name: string;
}

export interface PaletteGroups {
  myDrafts: PaletteItem[];
  otherDrafts: PaletteItem[];
  store: PaletteItem[];
}

// The composite palette's three lists. A published primitive is listed under
// store, whoever owns it; only never-published saved primitives are listed as
// drafts, so nothing appears twice.
export function paletteGroups(input: {
  drafts: TransformDraftDefinition[];
  /** Undefined until loaded: no drafts are listed before it is known. */
  published: (PaletteItem & { kind: "primitive" | "composite" })[] | undefined;
  ownIds: Set<number>;
}): PaletteGroups {
  const { drafts, published, ownIds } = input;
  const publishedIds = published && new Set(published.map((t) => t.transform_id));
  const myDrafts: PaletteItem[] = [];
  const otherDrafts: PaletteItem[] = [];
  for (const d of drafts) {
    if (d.kind !== "primitive" || !d.has_binary || !publishedIds || publishedIds.has(d.transform_id)) continue;
    const item = { transform_id: d.transform_id, name: d.name || `Transform ${d.transform_id}` };
    (ownIds.has(d.transform_id) ? myDrafts : otherDrafts).push(item);
  }
  return { myDrafts, otherDrafts, store: (published ?? []).filter((t) => t.kind === "primitive") };
}
