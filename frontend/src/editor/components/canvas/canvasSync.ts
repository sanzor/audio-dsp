import type { Edge, Node } from "reactflow";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import { flowToGraphRepr } from "@/editor/audio/pipeline/flowToGraphRepr";
import { resolveLegacyEdgePorts } from "./canvas-connections";

const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;

// Comparable form of what Save would persist. Object keys are sorted and numbers
// rounded because the server doesn't echo either back exactly (jsonb reorders
// keys; a float can come back one ulp off). Legacy edges get their port here as
// they do on the canvas, so that migration alone isn't an unsaved edit.
export function contentKey(
  nodes: Node[],
  edges: Edge[],
  definitions: ReadonlyMap<number, TransformDefinition>,
): string {
  const repr = flowToGraphRepr(nodes, resolveLegacyEdgePorts(nodes, edges, definitions));
  return JSON.stringify([repr.nodes.sort(byId), repr.edges.sort(byId)], (_, value) => {
    if (typeof value === "number") return Number(value.toPrecision(12));
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
    }
    return value;
  });
}

interface SavedGraphArrival {
  // The canvas shows another region or graph, or the graph was deliberately replaced.
  replaced: boolean;
  // Content keys: what the canvas holds, the saved graph it was last in step
  // with, and the saved graph now.
  canvas: string;
  baseline: string;
  incoming: string;
}

// Whether the canvas must be reloaded from the saved graph. Unsaved edits are
// only discarded by a replacement. The echo of our own save equals the baseline:
// content being saved is shown as saved from the moment it is sent.
export function shouldLoadSavedGraph({ replaced, canvas, baseline, incoming }: SavedGraphArrival): boolean {
  if (replaced) return true;
  if (incoming === baseline || incoming === canvas) return false;
  return canvas === baseline;
}
