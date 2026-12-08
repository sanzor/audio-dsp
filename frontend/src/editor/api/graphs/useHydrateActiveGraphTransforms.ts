import { useEffect, useMemo } from "react";
import { apiResolveTransformDefinitions } from "@/shared/catalog/TransformService";
import { useGraphStore } from "@/editor/state/GraphStore";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { useActiveGraphId } from "@/editor/api/graphs/useActiveGraphId";
import { usePreloadBinaries } from "@/shared/catalog/queries";

export function useHydrateActiveGraphTransforms(): void {
  const activeGraphId = useActiveGraphId();
  const activeGraph = useGraphStore((state) =>
    activeGraphId != null ? state.graphs.get(activeGraphId) : undefined
  );
  const definitions = useTransformStore((state) => state.definitions);
  const upsertDefinitions = useTransformStore((state) => state.upsertDefinitions);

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

  usePreloadBinaries(transformIds);

  useEffect(() => {
    if (transformIds.length === 0) return;

    const missingDefinitionIds = transformIds.filter((id) => !definitions.has(id));
    if (missingDefinitionIds.length === 0) return;

    let cancelled = false;

    const hydrate = async () => {
      try {
        const resolved = await apiResolveTransformDefinitions(missingDefinitionIds);
        if (!cancelled) upsertDefinitions(resolved);
      } catch (error) {
        if (cancelled) return;
        console.error("Failed to hydrate active graph transforms", error);
      }
    };

    void hydrate();
    return () => { cancelled = true; };
  }, [transformIds, definitions, upsertDefinitions]);
}
