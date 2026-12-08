// Editor canvas port handle ids: `in-<port_id>` on a transform node's target
// handles and `out-<port_id>` on its source handles (same shape as the creator
// composite canvas, but keyed by the numeric port_id the editor persists in
// graph_state edges as fromPortId / toPortId — not by port name).

export function inHandleId(portId: number): string {
  return `in-${portId}`
}

export function outHandleId(portId: number): string {
  return `out-${portId}`
}

// Returns the port id encoded in a handle id, or null for a missing handle
// (Source/Sink nodes have unnamed handles, and legacy edges have none) or one
// of the wrong direction.
export function parsePortHandle(handle: string | null | undefined, direction: 'in' | 'out'): number | null {
  if (!handle) return null
  const prefix = `${direction}-`
  if (!handle.startsWith(prefix)) return null
  const id = Number(handle.slice(prefix.length))
  return Number.isInteger(id) ? id : null
}
