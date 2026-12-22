// Who may edit what (decision 0014): every listed transform is usable, only
// its owner may edit, save, validate, publish or delete it.

/** "unknown" until the owner is known; treat it as not editable. */
export type TransformAccess = "owner" | "other" | "unknown";

// AuthUser.id is typed as a string but the backend sends a number, so both
// sides are compared as strings.
export function transformAccess(
  ownerUserId: number | undefined,
  userId: string | number | undefined
): TransformAccess {
  if (ownerUserId == null || userId == null) return "unknown";
  return String(ownerUserId) === String(userId) ? "owner" : "other";
}

export function splitByOwnership<T extends { owner_user_id: number }>(
  transforms: T[],
  userId: string | number | undefined
): { mine: T[]; others: T[] } {
  const mine: T[] = [];
  const others: T[] = [];
  for (const t of transforms) {
    (transformAccess(t.owner_user_id, userId) === "owner" ? mine : others).push(t);
  }
  return { mine, others };
}
