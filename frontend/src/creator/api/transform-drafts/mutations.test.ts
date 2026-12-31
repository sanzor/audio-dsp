import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { applySavedDraft } from "./mutations";
import { QUERY_KEYS } from "@/shared/api/queryKeys";
import type { TransformDraftDefinition } from "@/creator/domain/TransformDraftDefinition";

const draft = (transformId: number, source: string): TransformDraftDefinition => ({
  transform_id: transformId,
  source_code: source,
  metadata_json: null,
  name: null,
  description: null,
  kind: "primitive",
  has_binary: true,
});

describe("applySavedDraft", () => {
  it("updates the saved transform's cached draft and no other", () => {
    const qc = new QueryClient();
    const keyA = [...QUERY_KEYS.transformDrafts.byId(1), 7];
    const keyB = [...QUERY_KEYS.transformDrafts.byId(2), 7];
    qc.setQueryData(keyA, draft(1, "old"));
    qc.setQueryData(keyB, draft(2, "other"));

    applySavedDraft(qc, draft(1, "new"));

    expect(qc.getQueryData(keyA)).toEqual(draft(1, "new"));
    expect(qc.getQueryData(keyB)).toEqual(draft(2, "other"));
    expect(qc.getQueryState(keyA)?.isInvalidated).toBe(true);
    expect(qc.getQueryState(keyB)?.isInvalidated).toBe(false);
    qc.clear();
  });
});
