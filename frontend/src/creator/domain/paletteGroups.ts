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

// The composite palette's three lists. A transform appears in at most one:
// own ones under myDrafts, others' published ones under store, others'
// unpublished ones under otherDrafts.
export function paletteGroups(input: {
  drafts: TransformDraftDefinition[];
  published: (PaletteItem & { kind: "primitive" | "composite" })[];
  ownIds: Set<number>;
  usableIds: Set<number>;
  draftsResolved: boolean;
}): PaletteGroups {
  const { drafts, published, ownIds, usableIds, draftsResolved } = input;
  // Own published primitives leave the store only once own drafts are listed,
  // so they never vanish from both while drafts are loading or failed.
  const store = published.filter(
    (t) => t.kind === "primitive" && !(draftsResolved && ownIds.has(t.transform_id))
  );
  const storeIds = new Set(store.map((t) => t.transform_id));

  const myDrafts: PaletteItem[] = [];
  const otherDrafts: PaletteItem[] = [];
  for (const d of drafts) {
    if (d.kind !== "primitive" || !d.has_binary || !usableIds.has(d.transform_id)) continue;
    const item = { transform_id: d.transform_id, name: d.name || `Transform ${d.transform_id}` };
    if (ownIds.has(d.transform_id)) myDrafts.push(item);
    else if (!storeIds.has(d.transform_id)) otherDrafts.push(item);
  }
  return { myDrafts, otherDrafts, store };
}
