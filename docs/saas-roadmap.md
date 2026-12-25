# SaaS roadmap — from alpha to paying users

Living plan (started 2026-12-25). Updated as work lands; items move from
`[ ]` to `[x]` with the date and commit. The alpha detail lives in
`docs/alpha-bill-of-materials.md`; this file is the order of work above it.

Scope rule (decision 0016): the Creator's unit of work is the **draft**
(one author), the Editor's is the **track** (region sets × regions ×
graphs) inside a **workspace** that several users share. Sources are out
of scope until a feature needs them.

## Group 1 — finish the alpha

- [x] B2: wasmtime 30 → 36.0.25 LTS (2026-12-25). Newer majors need a
      toolchain bump past the pinned Rust 1.90; revisit with that.
- [x] B2: sqlx 0.7 → 0.8.6 (2026-12-25); 0.9 also needs a newer toolchain.
- [x] B2: `just audit` in CI, five reasoned ignores in the `justfile`
      (2026-12-25); HTTP/2 off in actix-web (removed vulnerable `h2`).
- [x] F2: worklet output safety (2026-12-25): NaN/Inf scrubbed per node,
      final output hard-clamped to ±1.0. Not yet checked by ear.
- [ ] Follow-up, not blocking: Rust toolchain bump (1.90 → current) to
      take wasmtime 52 / sqlx 0.9.
- [x] ~~Creator Try It with real sources~~ — dropped 2026-12-25 (0016).

## Group 2 — before a stranger can sign up

- [ ] Real email provider behind `EmailSender` (verification, invites).
- [ ] An admin path: a way to mark an account admin (login always issues
      `is_admin = false`).
- [ ] Password reset.
- [ ] One deployed environment: host, managed Postgres, TLS, backups.
- [ ] S10/S11: CSRF / websocket origin, no weak secret defaults.

## Group 3 — money

- [ ] Mount the Stripe webhook (code exists in `stripe/`, not routed).
- [ ] Enforce tier limits (`tier_configs` is stored, never read).
- [ ] Transform versioning, then leases (purchased/expiring grants).

## Group 4 — scale and cost

- [ ] Track audio out of Postgres (`track_storage` bytea) into object
      storage with signed URLs.
- [ ] A3–A7: streaming/range, compile worker offload, atomic writes.
- [ ] Error tracking and alerts.

## Group 5 — product

- [ ] Workspace sharing UI: invite, members, roles (backend exists).
- [ ] Copy-paste gaps (0013): region set → another track; across workspaces.
- [ ] Landing page.

## Log

- 2026-12-25: plan written; Section 1 security (S1/S2/S3/S9) already done.
- 2026-12-25: group 1 done (B2, F2). Next: group 2.
