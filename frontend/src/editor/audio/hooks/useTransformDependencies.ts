import { useCallback, useMemo } from "react"
import { transformDependencies, type TransformDependencies } from "@/editor/audio/pipeline/compositeDependencies"
import { usePreloadBinaries, useResolveTransformDefinitions } from "@/shared/catalog/queries"
import { useTransformStore } from "@/shared/catalog/TransformStore"

export interface TransformDownloads extends TransformDependencies {
  // The latest download that failed, and when.
  failure: { message: string; at: number } | null
  // Asks again for what has failed.
  retry: () => void
}

// Fetches what the given transforms need to run: definitions, following
// composites down level by level as they arrive, and the leaves' binaries.
// Composites have no binary, so none is requested for them.
export function useTransformDependencies(transformIds: number[]): TransformDownloads {
  const definitions = useTransformStore((s) => s.definitions)
  const dependencies = useMemo(
    () => transformDependencies(transformIds, definitions),
    [transformIds, definitions],
  )

  const definitionsQuery = useResolveTransformDefinitions(dependencies.missingDefinitionIds)
  const binariesQuery = usePreloadBinaries(dependencies.primitiveIds)

  const failed = definitionsQuery.error ? definitionsQuery : binariesQuery.error ? binariesQuery : null
  const message = failed?.error?.message
  const at = failed?.errorUpdatedAt
  const failure = useMemo(() => (message != null && at != null ? { message, at } : null), [message, at])

  const { isError: definitionsFailed, refetch: refetchDefinitions } = definitionsQuery
  const { isError: binariesFailed, refetch: refetchBinaries } = binariesQuery
  const retry = useCallback(() => {
    if (definitionsFailed) void refetchDefinitions()
    if (binariesFailed) void refetchBinaries()
  }, [definitionsFailed, refetchDefinitions, binariesFailed, refetchBinaries])

  return { ...dependencies, failure, retry }
}
