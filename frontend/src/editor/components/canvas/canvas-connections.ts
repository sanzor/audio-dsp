import type { Connection, Edge, Node } from "reactflow";
import type { TransformDefinition } from "@/shared/domain/Transform/TransformDefinition";
import { inHandleId, outHandleId, parsePortHandle } from "@/editor/audio/pipeline/portHandles";

type Definitions = ReadonlyMap<number, TransformDefinition>;

function definitionOf(node: Node | undefined, definitions: Definitions): TransformDefinition | undefined {
  if (!node || node.data.nodeType !== "default") return undefined;
  const transformId = node.data.transformId as number | null | undefined;
  return transformId != null ? definitions.get(transformId) : undefined;
}

// Edges saved before the editor had per-port handles carry no port. They are
// attached to the transform's first program input port (and its single output
// port) as soon as the definition is known, so each is resolved exactly once;
// edges that already name a port are never touched. Returns the same array
// when nothing changed.
export function resolveLegacyEdgePorts(nodes: Node[], edges: Edge[], definitions: Definitions): Edge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  let changed = false;

  const next = edges.map((edge) => {
    let patch: Partial<Edge> = {};
    let patched = false;

    if (!edge.targetHandle) {
      const inputs = definitionOf(byId.get(edge.target), definitions)
        ?.ports.filter((p) => p.direction === "input")
        .sort((a, b) => a.port_order - b.port_order);
      const port = inputs?.find((p) => p.kind === "program") ?? inputs?.[0];
      if (port) { patch = { ...patch, targetHandle: inHandleId(port.port_id) }; patched = true; }
    }
    if (!edge.sourceHandle) {
      const output = definitionOf(byId.get(edge.source), definitions)?.ports.find((p) => p.direction === "output");
      if (output) { patch = { ...patch, sourceHandle: outHandleId(output.port_id) }; patched = true; }
    }

    if (!patched) return edge;
    changed = true;
    return { ...edge, ...patch };
  });

  return changed ? next : edges;
}

// True while some edge touching a transform node still has no port, i.e. the
// legacy resolution above is waiting on a definition.
export function hasUnresolvedEdgePorts(nodes: Node[], edges: Edge[]): boolean {
  const isTransform = new Map(nodes.map((n) => [n.id, n.data.nodeType === "default"]));
  return edges.some(
    (e) => (isTransform.get(e.target) && !e.targetHandle) || (isTransform.get(e.source) && !e.sourceHandle),
  );
}

// Connection rules: no self-loops; no duplicate edge between the same pair of
// handles (two different ports of the same pair of nodes are fine); and a
// target port with cardinality "single" accepts one incoming edge only.
export function isConnectionAllowed(
  nodes: Node[],
  edges: Edge[],
  definitions: Definitions,
  connection: Connection | Edge,
): boolean {
  if (connection.source == null || connection.target == null) return false;
  if (connection.source === connection.target) return false;

  const sourceHandle = connection.sourceHandle ?? null;
  const targetHandle = connection.targetHandle ?? null;

  const duplicate = edges.some(
    (e) =>
      e.source === connection.source &&
      e.target === connection.target &&
      (e.sourceHandle ?? null) === sourceHandle &&
      (e.targetHandle ?? null) === targetHandle,
  );
  if (duplicate) return false;

  const targetNode = nodes.find((n) => n.id === connection.target);
  const portId = parsePortHandle(targetHandle, "in");
  const port = portId != null
    ? definitionOf(targetNode, definitions)?.ports.find((p) => p.direction === "input" && p.port_id === portId)
    : undefined;
  if (port?.cardinality === "single") {
    const taken = edges.some((e) => e.target === connection.target && (e.targetHandle ?? null) === targetHandle);
    if (taken) return false;
  }

  return true;
}
