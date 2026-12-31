// React Flow reports one Delete key press as two synchronous callbacks (wires
// first, then nodes). This collects both into one removal, so it is one undo step.
export function createRemovalBatch(remove: (nodeIds: number[], edgeKeys: string[]) => void) {
  let pending: { nodeIds: number[]; edgeKeys: string[] } | null = null;

  return (nodeIds: number[], edgeKeys: string[]) => {
    if (nodeIds.length === 0 && edgeKeys.length === 0) return;
    if (!pending) {
      pending = { nodeIds: [], edgeKeys: [] };
      queueMicrotask(() => {
        const batch = pending!;
        pending = null;
        remove(batch.nodeIds, batch.edgeKeys);
      });
    }
    pending.nodeIds.push(...nodeIds);
    pending.edgeKeys.push(...edgeKeys);
  };
}
