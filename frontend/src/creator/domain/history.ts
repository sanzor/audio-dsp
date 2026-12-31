// Snapshot undo/redo (agents/decisions/0022, point 8). `past` holds the states
// before each step, oldest first; `future` holds the undone states, the next
// one to redo last.
export interface History<T> {
  past: readonly T[];
  future: readonly T[];
}

export const MAX_UNDO_STEPS = 100;

export function emptyHistory<T>(): History<T> {
  return { past: [], future: [] };
}

// A new step: `before` is what undo returns to. Drops the redo stack.
export function record<T>(history: History<T>, before: T): History<T> {
  return { past: [...history.past, before].slice(-MAX_UNDO_STEPS), future: [] };
}

export function undo<T>(history: History<T>, present: T): { history: History<T>; present: T } | null {
  if (history.past.length === 0) return null;
  return {
    history: { past: history.past.slice(0, -1), future: [...history.future, present] },
    present: history.past[history.past.length - 1],
  };
}

export function redo<T>(history: History<T>, present: T): { history: History<T>; present: T } | null {
  if (history.future.length === 0) return null;
  return {
    history: { past: [...history.past, present], future: history.future.slice(0, -1) },
    present: history.future[history.future.length - 1],
  };
}
