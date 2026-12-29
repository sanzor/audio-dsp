# docs/

What is open, what is fixed, and in which order to do the rest. How the
system works and who owns what is in `agents/`.

- [`saas-roadmap.md`](saas-roadmap.md) — the open work in order, with Jira
  (KAN) keys, plus open decisions. Start here.
- [`alpha-bill-of-materials.md`](alpha-bill-of-materials.md) — status of every
  audit and walk-through ID: closed, or which ticket.
- [`test-strategy.md`](test-strategy.md) — why the test tiers look the way
  they do. The current rules are in `agents/testing-matrix.md`.
- `AUDIT_AND_ACTION_PLAN.md` (repo root) — the November audit, frozen. It
  defines the IDs; its statuses and line numbers are out of date.

## Updating

- Closing an item: transition the Jira ticket, remove it from the roadmap,
  and move its ID to Closed in the bill of materials.
- Check the code, not the commit message, before calling something fixed.
- This repo is public: keep exploitable detail in Jira.
