# 0017: The Creator is a playground; test sources belong to the user

- **Status:** Accepted
- **Date:** 2026-12-25
- **Supersedes:** 0016's "Sources: out of scope" bullet. The rest of 0016
  (scope is the draft / the track in a workspace) stands.

## Context

The user (single developer, 2026-12-25) clarified what "chain" means in
the Creator, right after 0016 deferred sources.

## Decision

- **The Creator is for experimentation.** You drag drafts (your own) and
  published transforms onto a React Flow canvas, wire them into a graph,
  pick a source, and run it to hear how it behaves.
- **A working graph can be saved as a composite transform**, but only
  after it verifies like a compile: its inputs and outputs exist and the
  ports connect with matching types.
- **Sources are back in scope, as Creator test inputs.** First an uploaded
  file, later recording yourself (live microphone input already exists).
  The Creator has no workspace (0016), so a source belongs to the **user**
  who uploaded it, not to a workspace.
- **The Editor stays as 0013/0016 say:** published transforms only,
  applied over sections (regions) of a track in a shared workspace.
  Recording into the Editor is a later idea.

## Consequences

- `/sources/*` moves from workspace scope (the `X-Project-Id` header) to
  owner scope, which also fixes Try it failing with a 400 when no workspace
  is active.
- `docs/saas-roadmap.md`'s MVP Creator section is rewritten around this.
- Open: whether the playground is a composite draft from the start (as
  today: you create and name a composite, then edit its graph) or an
  unnamed scratch canvas you later "save as composite".
