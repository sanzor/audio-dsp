import { describe, expect, it } from "vitest";
import { paletteGroups } from "./paletteGroups";
import type { TransformDraftDefinition } from "./TransformDraftDefinition";

const draft = (transform_id: number, patch: Partial<TransformDraftDefinition> = {}): TransformDraftDefinition => ({
  transform_id,
  source_code: null,
  metadata_json: null,
  name: `t${transform_id}`,
  description: null,
  kind: "primitive",
  has_binary: true,
  ...patch,
});
const published = (transform_id: number) => ({ transform_id, name: `t${transform_id}`, kind: "primitive" as const });
const ids = (items: { transform_id: number }[]) => items.map((i) => i.transform_id);

describe("paletteGroups", () => {
  // 1 own published, 2 own unpublished, 3 other's published, 4 other's unpublished.
  const input = {
    drafts: [draft(1), draft(2), draft(3), draft(4)],
    published: [published(1), published(3)],
    ownIds: new Set([1, 2]),
  };

  it("lists published ones in the store and only never-published drafts", () => {
    const groups = paletteGroups(input);
    expect(ids(groups.store)).toEqual([1, 3]);
    expect(ids(groups.myDrafts)).toEqual([2]);
    expect(ids(groups.otherDrafts)).toEqual([4]);
  });

  it("lists no drafts until the published list is known", () => {
    const groups = paletteGroups({ ...input, published: undefined });
    expect([...groups.myDrafts, ...groups.otherDrafts, ...groups.store]).toEqual([]);
  });

  it("skips composites and drafts without a saved build", () => {
    const groups = paletteGroups({
      ...input,
      drafts: [draft(2, { has_binary: false }), draft(4, { kind: "composite" })],
    });
    expect(groups.myDrafts).toEqual([]);
    expect(groups.otherDrafts).toEqual([]);
  });
});
