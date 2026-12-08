import type { Edge as RFEdge, Node as RFNode } from "reactflow"
import type { ActiveEdge, ActiveGraph, ActiveNode, ActiveRawInputEdge } from "@/shared/domain/ActiveGraph"
import { parsePortHandle } from "./portHandles"

function toNumericId(raw: string | number): number | null {
  const numeric = Number(raw)
  return Number.isFinite(numeric) ? numeric : null
}

export function buildRuntimeGraph(
  graphId: number | undefined,
  nodes: RFNode[],
  edges: RFEdge[],
): ActiveGraph | null {
  const sourceIds = new Set<number>()
  const sinkIds = new Set<number>()
  const runtimeNodes = new Map<number, ActiveNode>()

  for (const node of nodes) {
    const nodeId = toNumericId(node.id)
    if (nodeId == null) continue

    const nodeType = node.data.nodeType as string | undefined
    if (nodeType === "source") { sourceIds.add(nodeId); continue }
    if (nodeType === "sink") { sinkIds.add(nodeId); continue }

    const transformId = node.data.transformId as number | null | undefined
    if (transformId == null) continue

    runtimeNodes.set(nodeId, {
      id: nodeId,
      transformId,
      position: { x: 0, y: 0 },
      params: (node.data.params as Record<string, number> | undefined) ?? {},
      binary: null,
      binaryStatus: "idle",
      binaryError: null,
    })
  }

  if (runtimeNodes.size === 0) return null

  // A port id of -1 means "no usable port on this edge" (e.g. a legacy edge the
  // canvas hasn't resolved yet); the compiler rejects it as an unknown port
  // instead of silently routing it to port 0.
  const NO_PORT = -1
  const runtimeEdges = new Map<number, ActiveEdge>()
  const rawInputEdges: ActiveRawInputEdge[] = []
  for (const edge of edges) {
    const edgeId = toNumericId(edge.id)
    const fromNodeId = toNumericId(edge.source)
    const toNodeId = toNumericId(edge.target)
    if (edgeId == null || fromNodeId == null || toNodeId == null) continue

    // Edges into the Sink only mark the node as audible; they carry no signal
    // the compiler needs (a node with no forward consumer already writes to the
    // output). Nothing leaves the Sink or enters the Source.
    if (sinkIds.has(toNodeId) || sinkIds.has(fromNodeId) || sourceIds.has(toNodeId)) continue
    if (!runtimeNodes.has(toNodeId)) continue

    const toPortId = parsePortHandle(edge.targetHandle, "in") ?? NO_PORT

    if (sourceIds.has(fromNodeId)) {
      rawInputEdges.push({ id: edgeId, toNodeId, toPortId })
      continue
    }
    if (!runtimeNodes.has(fromNodeId)) continue

    runtimeEdges.set(edgeId, {
      id: edgeId,
      fromNodeId,
      toNodeId,
      fromPortId: parsePortHandle(edge.sourceHandle, "out") ?? NO_PORT,
      toPortId,
    })
  }

  return {
    id: graphId ?? null,
    regionId: null,
    name: "Live Canvas Graph",
    nodes: runtimeNodes,
    edges: runtimeEdges,
    rawInputEdges,
    isDirty: false,
    enabled: true,
  }
}
