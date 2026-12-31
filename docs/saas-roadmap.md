# SaaS roadmap — from alpha to paying users

The open work, in order. Rewritten 2026-12-30 after re-checking every open
item against the code.

- **Jira project KAN** holds the detail and status of each item.
- **This file** holds the order and the open decisions.
- **`agents/decisions/`** holds what was decided and why.
- **[`alpha-bill-of-materials.md`](alpha-bill-of-materials.md)** maps audit
  IDs (S/D/F/A) and walk-through IDs (E/C) to "closed" or a ticket.

This repo is public: describe security problems in Jira, not here.

Scope rule (decision 0016): the Creator's unit of work is the **draft** (one
author), the Editor's is the **track** (region sets × regions × graphs) inside
a **workspace** that several users share. Sources are Creator test inputs
owned by the user (decision 0017).

## Do first

- KAN-37 Finish the repo clean-up (what is left is on the GitHub side).

## MVP — finish both flows (epic KAN-4)

Both flows work end to end for the main path. What is left:

1. KAN-10 Editor: destructive apply — render the selected region set over the
   track and overwrite the stored audio (0018, 0019).
2. KAN-11 Editor: verify that the whole arrangement saves and reloads.
3. KAN-57 Saving, first part: a finished save never overwrites or hides newer
   edits (0022).
4. KAN-58 Undo / redo on both canvases (0022).
5. KAN-57 Autosave on both canvases (0022).
6. KAN-13 Creator: Validate and Publish reject duplicate ids and dangling
   leaves; cycles stay allowed (0020). Save accepts anything (0022).
7. KAN-29 Immutable transform versions (done), pinned in composites and region
   graphs (0021).
8. KAN-55 Editor: save wires by port name, not position (with KAN-29).
9. KAN-54 Upgrade a pinned transform, with a contract check.
10. KAN-12 Creator: persist composite node params (after KAN-29: same node
    format).
11. KAN-14 Editor: copy-paste gaps, and regions in a set never overlap (0019).

## Audio runtime quality (epic KAN-36)

- KAN-50 Transform ABI: sample rate, no per-block allocations. Do it early:
  each published time- or frequency-based transform makes it more expensive.
- KAN-48 Editor: resume the audio context on Play; volume after the effects.
- KAN-47 Creator Try it: Stop / double Play during loading.
- KAN-49 Reset transform state on seek; fade the bypass toggle.
- KAN-51 Refresh binaries after a republish; compile off the audio thread.

## Group 2 — before a stranger can sign up (epic KAN-6)

- KAN-39 Safe response headers for stored audio.
- KAN-23 CSRF, no weak secrets.
- KAN-40 Rate limits.
- KAN-41 Health checks, SIGTERM, Helm chart that matches the app.
- KAN-22 One deployed environment: host, managed Postgres, TLS, backups
  (needs KAN-41).
- KAN-25 Generic SMTP `EmailSender` (`lettre`; no paid provider). Until then,
  invite users by hand: login never checks `is_verified`.
- KAN-24 Password reset (needs KAN-25).

## Group 3 — money (epic KAN-7)

- KAN-38 Only payments and admins create billing records. Before KAN-28.
- KAN-26 Admin path: `users.is_admin` into the token; admin routes behind JWT.
- KAN-27 Mount the Stripe webhook.
- KAN-28 Enforce tier limits.
- KAN-56 Transform leases and grant management (needs KAN-29).

## Group 4 — scale and cost (epic KAN-8)

- KAN-30 Track audio out of Postgres into object storage.
- KAN-31 Stream track audio instead of downloading it whole (with KAN-30).
- KAN-45 Upload and save path: validation, blocking work, atomic writes.
- KAN-46 Compile in a sandboxed worker; smaller API image.
- KAN-32 Error tracking, metrics, alerts.

## Group 5 — product (epic KAN-9)

- KAN-33 Workspace sharing UI: invite, accept, members, roles.
- KAN-34 Copy a region set to another track and across workspaces (0013).
- KAN-35 Landing page.

## Housekeeping (epic KAN-5)

- KAN-16 E2E scenarios green on `main`, then make E2E blocking.
- KAN-43 Delete the unused server-side player.
- KAN-17 Rust toolchain 1.90 → current (unblocks newer wasmtime and sqlx).
- KAN-18 DB tests for the Editor's workspace-scoped queries.
- KAN-19 Editor authorization tidy-up.
- KAN-21 "Unavailable" node state; needed once a transform can be private.
- KAN-44 Dead files and tables.

## Open decisions

- **Catalog:** who curates "public" transforms besides admins, and whether a
  transform can be discoverable but not usable.
- **Composites and access:** does using a composite grant use of its leaves?

## Log

- 2026-12-25: plan written; group 1 (vulnerable dependencies, worklet output
  safety) done.
- 2026-12-27 to 29: the two core flows fixed and browser-checked (E1–E4,
  C1–C3, C5); smaller fixes E6–E8, C7, C8 not yet browser-checked.
- 2026-12-30: open work filed in Jira. Later the same day: re-checked against
  the code, KAN-36 to KAN-51 added, KAN-15 closed (recording into a source
  already exists), KAN-20 folded into KAN-19.
- 2026-12-30: branch merged into `main` (KAN-42). Leftover project copy, audio
  files and audit text removed from the tree and the history, so commit IDs
  from before this date no longer resolve. Seeds use generated music.
- 2026-12-31: transform versions and pinning decided (0021). KAN-29 moved into
  the MVP, KAN-54 to KAN-56 added.
- 2026-12-31: autosave and undo decided (0022), ahead of the version pins.
