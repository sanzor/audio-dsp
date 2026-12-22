# docs/

Project-status documents: audit findings, what's actually fixed vs. still
open, and release-readiness tracking. This is distinct from `agents/`:

- `agents/` = current-state references (architecture, ownership, invariants,
  conventions) and the agent roster/decision log. Read those to know *how
  the system works and who owns what*.
- `docs/` = point-in-time findings about *what's broken and what's been
  fixed*. Read these to know what's safe to ship and what still needs work.

## Contents

- [`alpha-bill-of-materials.md`](alpha-bill-of-materials.md) — what's
  required before this product can go to a limited alpha, grouped by
  blocking/required/deferred, with everything cross-checked against the
  current code (not just the original audit text).
- [`audit-verification-2026-12.md`](audit-verification-2026-12.md) — item-by-item
  re-verification of `CODEBASE_REVIEW.md` and `AUDIT_AND_ACTION_PLAN.md`
  against the code as of this branch (`frontend/surface-layout`,
  commit `5f62be0`). Use this instead of re-reading the full audit when you
  need to know "is S3 actually fixed yet" — it's been re-checked against
  real file contents, not trusted from commit messages.

## Source documents (repo root, unchanged)

- `CODEBASE_REVIEW.md` — first-pass review, 2026-11-05.
- `AUDIT_AND_ACTION_PLAN.md` — the full audit + phased plan, 2026-11-06,
  supersedes the review above. This is the canonical list of issue IDs
  (S1-S11, D1-D13, F1-F18, A1-A7) referenced throughout `docs/`.

## Updating these docs

When you fix an item from the audit or close a BOM line, update
`audit-verification-2026-12.md`'s status for that ID and move the
corresponding line in `alpha-bill-of-materials.md`. Don't just trust a
commit message that claims a fix — re-grep the actual code, the same way
this pass did. Commit messages and even prior audit notes have been wrong
about what's actually been merged (see the branch-lineage note in
`audit-verification-2026-12.md`).
