import { useMemo } from "react"
import { transformDependencies, type TransformDependencies } from "@/editor/audio/pipeline/compositeDependencies"
import { usePreloadBinaries, useResolveTransformDefinitions } from "@/shared/catalog/queries"
import { useTransformStore } from "@/shared/catalog/TransformStore"

// Fetches what the given transforms need to run: definitions, following
// composites down level by level as they arrive, and the leaves' binaries.
// Composites have no binary, so none is requested for them.
export function useTransformDependencies(transformIds: number[]): TransformDependencies {
  const definitions = useTransformStore((s) => s.definitions)
  const dependencies = useMemo(
    () => transformDependencies(transformIds, definitions),
    [transformIds, definitions],
  )

  useResolveTransformDefinitions(dependencies.missingDefinitionIds)
  usePreloadBinaries(dependencies.primitiveIds)

  return dependencies
}
