import { describe, expect, it, vi } from "vitest";
import { useGraphStore } from "@/editor/state/GraphStore";
import type { Graph } from "@/editor/domain/Graph/Graph";
import { useSaveGraphState } from "./mutations";

vi.mock("@tanstack/react-query", () => ({
  useMutation: (options: unknown) => options,
  useQueryClient: () => ({ invalidateQueries: () => {} }),
}));

type OnSuccess = (data: { graph: Graph }, params: { graphId: number; replacesCanvas?: boolean }) => void;

describe("useSaveGraphState", () => {
  const { onSuccess } = useSaveGraphState() as unknown as { onSuccess: OnSuccess };
  const graph = { id: 1, nodes: [], edges: [] } as unknown as Graph;

  it("marks a replacing save in the same tick as it stores the graph, and no other", () => {
    useGraphStore.getState().addGraph({ ...graph });
    onSuccess({ graph }, { graphId: 1 });
    expect(useGraphStore.getState().revisions.get(1)).toBeUndefined();

    onSuccess({ graph }, { graphId: 1, replacesCanvas: true });
    expect(useGraphStore.getState().revisions.get(1)).toBe(1);
  });
});
