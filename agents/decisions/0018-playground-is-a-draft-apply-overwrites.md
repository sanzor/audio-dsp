# 0018: The playground is a draft chosen at creation; destructive apply overwrites

- **Status:** Accepted
- **Date:** 2026-12-25
- **Answers:** the open question in 0017, and the Editor's open question in
  `docs/saas-roadmap.md`.

## Context

0017 left open whether the Creator playground is a composite draft from the
start or a scratch canvas saved later; the roadmap left open whether the
Editor's destructive apply keeps the original audio. The user (single
developer, 2026-12-25) answered both.

## Decision

- **Creator:** there is no separate scratch canvas. You create a draft in
  the create modal, choose primitive or composite there, press Create, and
  that draft is your playground. (The modal already works this way.)
- **Editor:** destructive apply renders the track's graphs over its audio
  and **overwrites** the track's stored audio (`track_storage`). No undo, no
  kept original, no versions for now.

## Consequences

- No "save as composite" flow is built; a composite draft's verify-on-save
  is the existing validate/save path.
- `track_storage` stays 1:1 with `tracks`; versioning is not added.
- `docs/saas-roadmap.md` updated.
