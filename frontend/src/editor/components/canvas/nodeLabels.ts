import type { Node } from "reactflow";
import type { TransformSummary } from "@/shared/domain/Transform/TransformSummary";

// Node labels as the catalog names them now; unchanged nodes keep their identity.
export function withCatalogLabels(
  nodes: Node[],
  summaries: ReadonlyMap<number, Pick<TransformSummary, "name">>,
): Node[] {
  return nodes.map((node) => {
    const { nodeType, label: current } = node.data;
    const transformId = node.data.transformId as number | null | undefined;
    const label =
      nodeType === "source" ? "Input"
      : nodeType === "sink" ? "Output"
      : transformId != null ? (summaries.get(transformId)?.name ?? current)
      : current;
    return label === current ? node : { ...node, data: { ...node.data, label } };
  });
}
