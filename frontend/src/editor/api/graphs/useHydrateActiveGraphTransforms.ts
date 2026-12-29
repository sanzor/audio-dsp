import { useMemo } from "react";
import { useGraphStore } from "@/editor/state/GraphStore";
import { useActiveGraphId } from "@/editor/api/graphs/useActiveGraphId";
import { useTransformDependencies } from "@/editor/audio/hooks/useTransformDependencies";

export function useHydrateActiveGraphTransforms(): void {
  const activeGraphId = useActiveGraphId();
  const activeGraph = useGraphStore((state) =>
    activeGraphId != null ? state.graphs.get(activeGraphId) : undefined
  );

  const transformIds = useMemo(() => {
    if (!activeGraph) return [];
    return Array.from(
      new Set(
        activeGraph.nodes
          .map((node) => node.transformId)
          .filter((id): id is number => id != null)
      )
    );
  }, [activeGraph]);

  useTransformDependencies(transformIds);
}
