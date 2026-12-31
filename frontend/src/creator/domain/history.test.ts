import { describe, expect, it } from "vitest";
import { emptyHistory, MAX_UNDO_STEPS, record, redo, undo, type History } from "./history";

describe("history", () => {
  it("has nothing to undo or redo when empty", () => {
    expect(undo(emptyHistory<number>(), 0)).toBeNull();
    expect(redo(emptyHistory<number>(), 0)).toBeNull();
  });

  it("undoes and redoes in order", () => {
    const history = record(record(emptyHistory<number>(), 0), 1);
    const first = undo(history, 2)!;
    const second = undo(first.history, first.present)!;
    expect([first.present, second.present]).toEqual([1, 0]);
    const again = redo(second.history, second.present)!;
    expect(again.present).toBe(1);
    expect(redo(again.history, again.present)!.present).toBe(2);
  });

  it("clears redo on a new step", () => {
    const undone = undo(record(emptyHistory<number>(), 0), 1)!;
    expect(record(undone.history, undone.present).future).toEqual([]);
  });

  it("drops the oldest step past the limit", () => {
    let history: History<number> = emptyHistory();
    for (let i = 0; i <= MAX_UNDO_STEPS; i++) history = record(history, i);
    expect(history.past).toHaveLength(MAX_UNDO_STEPS);
    expect(history.past[0]).toBe(1);
  });
});
