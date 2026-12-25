# 0016: Scope is the draft (Creator) and the track in a workspace (Editor); sources deferred

- **Status:** Accepted; the "Sources: out of scope" bullet is superseded by 0017
- **Date:** 2026-12-25

## Context

While planning the work from alpha to SaaS, the Creator's "Try it" with a
real source was found to 400 when no workspace is active, because
`/sources/*` is workspace-scoped by the `X-Project-Id` header. Fixing it
would have meant deciding where sources live. The user (single developer,
2026-12-25) said sources don't matter yet, and restated the scope of
each surface.

## Decision

- **Creator:** the unit of work is the **draft**. For now one user works
  on transforms; access is the transform owner plus grants (0013, 0014).
  No workspace is involved.
- **Editor:** the unit of work is the **track**, which owns its region
  sets, regions and graphs. A track lives in a **workspace**, and the
  workspace is what several users share (0013, permissions per 0015).
- **Sources:** out of scope. No work on sources (their scoping, the
  Creator "Try it" source picker, their storage) until a feature needs
  them. The existing code stays as it is.

## Consequences

- The BOM item "Creator Try It with a real source 400s" is dropped, not
  fixed.
- `docs/saas-roadmap.md` records this as its scope rule.
