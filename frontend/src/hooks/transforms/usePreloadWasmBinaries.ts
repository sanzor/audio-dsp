import { useMemo } from "react";
import { useTransformStore } from "@/shared/catalog/TransformStore";
import { usePreloadBinaries } from "@/shared/catalog/queries";

export function usePreloadWasmBinaries(): void {
  const summaries = useTransformStore((s) => s.summaries);
  const transformIds = useMemo(() => [...summaries.keys()], [summaries]);
  usePreloadBinaries(transformIds);
}
