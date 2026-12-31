# 0022: Both canvases autosave, with undo; source code keeps an explicit save

- **Status:** Accepted
- **Date:** 2026-12-31
- **Tickets:** KAN-57 (saving), KAN-58 (undo).

## Context

The Editor drops unsaved graph edits without a word when another region or
track is selected or the Creator is opened, and a finished save replaces the
canvas, losing edits made while it ran. The Creator prompts when switching
transforms, but marks edits made during a save as saved. Neither surface warns
on closing the tab, and neither canvas has undo.

The user (single developer, 2026-12-31) chose autosave, kept the Save button,
and accepted undo by snapshots.

## Decision

1. **Region graphs and composite drafts save themselves**, shortly after the
   last change and at once when the user leaves them (another selection,
   another surface). The Save button stays, as "save now".
2. **The trigger is a change or leaving, never losing mouse focus.** Clicking
   empty canvas never saves or discards anything.
3. **Autosave only stores.** It never compiles, publishes, creates a version
   or interrupts playback, and it accepts incomplete graphs. Publish does the
   checking.
4. **A finished save never changes the canvas** or marks later edits as saved.
5. **A failed save keeps the edits**, says so, and closing the tab warns.
6. **Primitive source is not autosaved**, because Save compiles it. A backup in
   the browser is offered after a reload.
7. **Region bounds keep their edit mode** with Save, Cancel and the prompt.
8. **Both canvases have undo / redo**, using snapshots of the graph rather than
   reverse operations: in memory, per open graph, at most 100 steps, one step
   per user action. An undo is a change like any other, so it is autosaved.

## Consequences

- Order: point 4, then undo, then autosave, so an accidental delete is never
  saved with no way back. Version pins (0021, KAN-29) follow.
- A composite's disabled nodes must be stored. Save leaves them out today, so
  autosave would turn "disable" into "delete".
- KAN-13 can't make Save reject an invalid composite. Its checks belong to
  Validate and Publish. This changes 0020's "save should run the same checks
  as publish".
- Two users in one workspace overwrite each other's graph more often; KAN-45
  holds the version check for that.
- `agents/invariants.md` and `agents/architecture.md` change with the code.
