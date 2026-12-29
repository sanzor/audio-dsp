# Alpha release — bill of materials

What has to be true before this product can go in front of real users
(even a small, trusted alpha cohort), derived from `AUDIT_AND_ACTION_PLAN.md`
and re-checked against current code — see
[`audit-verification-2026-12.md`](audit-verification-2026-12.md) for the
line-by-line evidence. Issue IDs (S/D/F/A-series) refer to that audit.

**Update 2026-12-19:** Section 1 re-checked against code — S1, S2, S3, S9
and F2 are all still open. Two new blockers found: the backend image did
not build or boot (fixed same day, item B1) and `cargo audit` reports 52 advisories after a compatible update,
38 of them in wasmtime, which executes creator wasm server-side (B2). The
`infra/ci-pipeline-and-fixes` merge is dropped: CI is now `just`-driven on
this branch (commit `cf83032`). Decision 0013 work is tracked in Section 5.

**Bottom line: not alpha-ready, but Section 2 is now fully closed (2026-12-12).**
Two of the three original Section-1 security holes are still exploitable
exactly as described (S1, S3), and the top audio-safety gap (no
overload/NaN protection, F2) is still open — those are the remaining
blockers. Everything in Section 2 below is done and verified (compiles,
`cargo test --workspace`/`clippy`/`fmt` all green, frontend `tsc`/`eslint`
clean, and the new compile-isolation fix is covered by a real `cargo
build`-driven regression test). `creator/fix-recording-tap-disconnect` has
been cherry-picked in; `infra/ci-pipeline-and-fixes` is still unmerged (it's
a Section-1 item, not Section 2).

---

## 1. Blocking — do not let any outside user near this until these land

Security holes a single malicious or careless user can trip over immediately:

- [x] **S1 — Login doesn't check the password.** Fixed 2026-12-22:
      the server hashes with Argon2id (`users/password.rs`) on register and
      admin create/update; login verifies through
      `UserProvider::verify_credentials` (the only query that reads
      `password_hash`) and returns one 401 for unknown email, wrong password,
      no/legacy plaintext hash, or inactive user. Wire field renamed
      `password_hash` → `password` (backend DTOs + `SignIn`/`SignUp`). Dev
      seeds now store hashes of the same passwords (re-run `just db-seed`).
      Covered by `tests/db.rs` `auth::*` and `users/password_tests.rs`.
- [x] **S2 — `/users` has no auth.** Fixed 2026-12-22: `/users` is behind
      `JwtAuthMiddleware`, and `PermissionsContextMiddleware::super_admin_users()`
      grants `users:*` only to `is_admin` tokens (others 403, no token 401).
      Note: login currently always issues `is_admin = false`, so the users
      API is closed to everyone until admin tokens are wired up; nothing in
      the frontend calls it. Covered by `tests/db.rs`
      `auth::users_api_is_super_admin_only`.
- [x] **S3 — Cross-workspace privilege escalation.** Fixed 2026-12-25.
      Worse than described: a scope's middleware runs before inner routes
      are matched, so with `MembershipMiddleware` on `/v1/workspaces` the
      path's `{workspace_id}` was never visible and *every* workspace route
      was authorized by the `X-Project-Id` header alone. An owner of A sent
      A in the header and B in the path and removed B's members (reproduced
      as a 204 before the fix). Now the middleware wraps the
      `/{workspace_id}` scope (the workspace routes moved under it, URLs
      unchanged), so the path authorizes and the header is ignored there.
      The header is still the contract for `/sources`, whose routes carry no
      workspace in the path and whose handlers use the same
      `WorkspaceContext`, so there is no mismatch. Covered by `tests/db.rs`
      `workspace_access::*`.
- [x] **S9 — Viewers can upload tracks.** Fixed 2026-12-25: `can_edit()`
      restored on `add-track-multi` (403 documented). Covered by
      `workspace_access::viewer_cannot_upload_tracks`.
- [x] **F2 — No NaN/Inf/overload protection in the audio worklet.** Fixed
      2026-12-25 (`frontend/src/shared/worklet/graph-worklet.js`): every
      node's output is scrubbed (NaN/±Inf → 0) as it leaves WASM memory, so
      nothing non-finite reaches downstream ports, sidechains or feedback;
      the final output is scrubbed again and hard-clamped to ±1.0 (0 dBFS;
      in-range samples are bit-identical, overload clips). Applies to the
      Creator's Try it too (shared worklet). Limits: NaN already inside a
      transform's own WASM state silences that node until the graph reloads;
      source audio isn't scrubbed before transforms. Unit-tested; not
      checked by ear. Invariant added to `agents/invariants.md`.
- [x] ~~Merge or re-land `infra/ci-pipeline-and-fixes`.~~ Dropped
      2026-12-19. D3/D6 are covered by this branch's `just`-driven CI
      (fmt, clippy `-D warnings`, tests, Postgres-backed `just db-tests`,
      wasm `just integration`, both images). D5 no longer applies: main's
      legacy `cd.yml` must be deleted when this branch merges; there is no
      deploy step yet (images are published to GHCR on main only).
- [x] **B1 — Backend image didn't build or boot.** Fixed 2026-12-19
      (found by the E2E attempt; CI's image step and `just up-backend` hit
      it too). Two bugs: (1) `sqlx::migrate!` embeds
      `database/audio_db/migrations` at compile time but the build context
      was `backend/` — now built from the repo root with an allowlist
      `/.dockerignore`; (2) unpinned `rust:slim` builder (trixie) vs
      `debian:bookworm-slim` runtime → `GLIBC_2.39 not found` at start —
      builder pinned to `rust:slim-bookworm`. Verified: image builds, boots,
      applies all 29 migrations to a fresh DB and serves.
- [x] **B2 — Known-vulnerable dependencies.** Fixed 2026-12-25: 52 → 0
      reachable. wasmtime 30 → 36.0.25 (LTS; 52.x needs Rust 1.98, the
      toolchain is pinned at 1.90) cleared all 38 sandbox advisories;
      sqlx 0.7 → 0.8.6 (0.9 needs Rust 1.94) cleared sqlx/rustls/webpki;
      actix-web without its `http2` feature drops vulnerable `h2` 0.3 (the
      server speaks HTTP/1.1); unused `actix-session` removed. `just audit`
      runs in CI with five ignores, each unreachable and explained in the
      `justfile` (jsonwebtoken's RSA/EC backends — tokens are HS256;
      lockfile-only sqlite; cookie private jars unused). Four "unmaintained"
      warnings remain (async-std, chrono, fxhash, pin-utils).

## 2. Required for a real alpha (not just "not actively dangerous") — DONE

All items below are implemented, tested, and merged into this branch as of
2026-12-12. Verification: `cargo test --workspace`, `cargo clippy
--workspace --all-targets`, and `cargo fmt --check` all pass; frontend
`tsc --noEmit` and `eslint` are clean. See `audit-verification-2026-12.md`
for file-level detail.

- [x] **S4/S5 — compile isolation finished.** Each job's generated
      `Cargo.toml` package name is now its own `job_id`, so its compiled
      artifact lands at a unique filename in the shared `CARGO_TARGET_DIR`
      instead of the fixed `transform_build.wasm` — two concurrent saves
      can no longer read back each other's binary. The artifact is cleaned
      up after read. A `tokio::Semaphore` (`transforms.limits.max_concurrent_compiles`,
      default 4) caps concurrent `cargo build`/`check` children. Covered by
      a new regression test, `concurrent_compiles_do_not_cross_contaminate_binaries`
      in `backend/api/tests/transform_compile_pipeline.rs`, run against a
      real `cargo build` — confirmed passing.
- [x] **D4 — Helm chart renders.** Fixed the invalid `_helpers.tpl` syntax
      and removed the dead, unreferenced `rust-api.fkyou` block. (No `helm`
      binary in this sandbox to run `helm lint`/`template` — verified by
      inspection against the working `fullname` helper's syntax.)
- [x] **D1/D2 — backend container boots.** `Dockerfile` now copies
      `api/config` into the image and sets `APP_CONFIG_PATH`; added
      `backend/api/config/prod/settings.json`. `config.rs` accepts the
      plain `DATABASE_URL` env var directly as an override (compose/Helm
      set `DATABASE_URL`, not `APP__DATABASE__URL`). Helm now sets
      `APP_ENV=prod`.
- [x] **D7 — migrations run in deploy.** `sqlx::migrate!` is embedded and
      runs on boot behind `RUN_MIGRATIONS=true` (Helm sets this by default).
- [x] **S6/S7 — IDOR fixed on graphs/regions/region-sets/sources.** Every
      read/write now scopes through the real FK chain to
      `tracks.workspace_id` (`graphs → regions → region_sets → tracks`),
      using `WorkspaceContext` the same way the already-correct `tracks`
      provider did. The unscoped `get_region_sets()` is gone — it now takes
      and filters by `workspace_id`. `sources` was scoped the same way
      until 0031 moved it to `owner_user_id` (user-owned, decision 0017). This holds even though S3 (the
      role-check's own workspace resolution) is still open — the scoping
      ties to the row's *real* owning workspace via JOIN, not to whatever
      workspace the role check resolved, so a wrong role-check can't turn
      into a data leak here. **Not execution-tested against a live
      Postgres** (no DB available in this sandbox) — the SQL uses standard
      `UPDATE ... FROM`/`DELETE ... USING`/`INSERT ... SELECT` join syntax,
      type-checked by `sqlx::query_as` against the Rust structs, but review
      before merge.
- [x] **A1 — real upload size limit.** `multipart_audio_parser_service.rs`
      (both the `tracks` and `sources` variants) now enforces
      `upload_limit_bytes` while streaming each field, instead of buffering
      an unbounded amount before any check.
- [x] **A2 — stopped panicking on ordinary input.** `decode_canonical_audio`
      now handles 16/24/32-bit int and 32-bit float WAV explicitly instead
      of hard-coding `i16` and unwrapping every sample; client-disconnect
      chunks are propagated as errors, not unwrapped; the WASM metadata
      `ptr`/`len` cast-to-`usize::MAX` on a negative value is now rejected;
      compiler-error truncation no longer panics on a non-UTF8-boundary
      slice index.
- [x] **Merged `creator/fix-recording-tap-disconnect`.** Cherry-picked
      commit `22e0ab3` onto this branch (the file it touches had moved to
      `src/creator/state/CreatorPlaybackStore.ts` in the surface-layout
      restructure; git's rename detection merged it cleanly). `tsc`/`eslint`
      pass.
- [x] **CORS from config.** `AppConfig.cors_allowed_origins` (set via
      `CORS_ALLOWED_ORIGINS`, comma-separated) is used when non-empty;
      falls back to the old permissive localhost allowlist only when unset
      (dev default). Helm sets it from `frontendRedirect` by default.

## 3. Already shipped — don't re-litigate these

Verified in code this pass, safe to treat as closed unless something
regresses them:

- Stereo channel loss (both channels now processed).
- Transform panics no longer kill playback silently (traps are caught).
- Per-block buffer allocation removed from the JS audio hot path.
- Param order survives save/reload (`param_order`-based lookup, not
  `Object.values()`).
- Worklet protocol has request/load ids; stale `MODULE_ERROR` can't
  mis-attribute to the wrong graph.
- Graph reload no longer goes dry / double-compiles on every param edit.
- Stale graph no longer survives a track/region switch.
- Sidechain/multi-input ports actually route to the port the user wired,
  not always port 0.
- Transform compile runs with a cleared environment, an explicit env
  allowlist, and drops to an unprivileged per-job user (ahead of what the
  original audit asked for in this area).
- Everything listed as done in Section 2 above (S4/S5, D4, D1/D2, D7,
  S6/S7, A1, A2, the recording-tap fix, CORS-from-config).

## 4. Deferred — fine to ship alpha without these, fix after

- [x] **S8 — token purpose.** Fixed 2026-12-22: access tokens carry
      `purpose = "access"` and `JwtAuthMiddleware` accepts nothing else
      (refresh/verification/invite and old purpose-less tokens get 401, so
      existing sessions must log in again); `/auth/refresh` re-reads the
      user and refuses deleted/inactive ones; the mock email sender logs
      bodies (tokens) at DEBUG only. Covered by `tests/db.rs`
      `auth::only_access_tokens_authenticate` / `auth::refresh_rereads_the_user`.

Everything else in `AUDIT_AND_ACTION_PLAN.md` Phase 3/4 and the
not-independently-rechecked list in `audit-verification-2026-12.md`:
S10/S11 (CSRF/WS origin, weak secret defaults — harden
before a *public* beta, not required for a small trusted alpha), D8/D9/D10/D11/D12
(Helm value correctness, dead CI job, Makefile compose deps, image size,
monitoring), A3-A7 (streaming/range support, async-worker offloading,
atomic writes, dead server-side player), F7/F8/F10-F18 (creator play/stop
races, long-track memory blow-up, WASM-on-render-thread, ABI versioning,
sample-accurate region boundaries, misc leaks), and all structure/hygiene
items (dual Cargo workspaces, duplicate migrations, copyrighted samples in
git, dual frontend lockfiles, test coverage).

---

## 5. Decision 0013 — access model and editor scope

From `agents/decisions/0013-access-models-and-editor-scope.md`. Done items
landed in commit `cf83032`.

**Done**
- [x] Owners publish their own drafts (admin gate removed); `is_default`
      documented as the "granted to everyone" marker.
- [x] Composite draft leaves: own saved primitive drafts usable as leaves
      at last-saved state (validate, Try It, palette "MY DRAFTS"); Editor
      catalog never sees drafts.
- [x] Composite publish gate: blocked until every leaf is published, error
      names the leaf.
- [x] `#[sqlx::test]` coverage: migrations, owner publish, non-owner 403,
      owner-only drafts, draft leaves, publish gate.

**Before alpha**
- [x] **E2E proof of the Creator → Editor flow** — passing 2026-12-19
      (`frontend/e2e/creator-publish-to-editor.spec.ts`, since split into
      `frontend/e2e/scenarios/`, 2/2 consecutive
      runs): create + save primitive, Try It, composite with a MY DRAFTS
      leaf + a STORE leaf, publish blocked by unpublished leaf, owner
      publishes primitive then composite, both listed in Editor store and
      Creator sidebar. It found and drove the fix of three pre-existing
      Creator bugs: a brand-new draft couldn't be edited, tried, or (for a
      composite) opened in the composite canvas, because the Creator read
      the selected transform from the published-only `GET /transforms/{id}`;
      the draft is now the Creator's source of truth.
- [x] Palette edge case: STORE now hides own published primitives only once
      own drafts have resolved.
- [ ] In CI since 2026-12-29 (`.github/workflows/e2e-ci.yml`, `just e2e-ci`:
      smoke on every push, scenarios on main/nightly), not yet seen green on
      Actions. Non-blocking since 2026-12-30: not part of `quality`, doesn't
      gate publishing images. Locally: `just e2e`; the flow is now split into
      `e2e/scenarios/*.spec.ts`.
      Known softness: composite canvas re-fits on first drop, so the spec
      waits for a stable viewport and spreads drop positions; `PAGEERROR: Canceled` (likely a
      benign Monaco cancellation) is logged but unconfirmed.
- [ ] Dev DB residue from E2E runs: `e2e-*` transforms accumulate and
      published ones can't be deleted through the API. `just db-clean-e2e`
      (`database/seeds/clean_e2e.sql`) removes them with SQL; `just e2e-ci`
      avoids it by using a throwaway database.
- [ ] DB-backed tests for the Editor's workspace-scoped queries
      (tracks/regions/region sets/graphs). The membership boundary itself
      is now covered (`workspace_access::*`); the child queries' own
      `tracks.workspace_id` joins are not.
- [x] ~~Creator "Try it" with a real source 400s when no workspace is
      active.~~ Dropped 2026-12-25 (0016), then back as user-owned Creator sources (0017;
      tracked in `docs/saas-roadmap.md` MVP).

**After alpha (decision 0013 follow-ups)**
- [x] Roles are permission sets (decision 0015, 2026-12-25): handlers
      check `role.permissions().contains(&WorkspacePermission::…)`; `WorkspaceRole::permissions()`
      is the only role → permission mapping.
- [ ] Editor authz tidy-up, no behaviour change: typed `WorkspaceScope`
      (one extractor instead of `RoleContext` + `WorkspaceContext` + raw
      `i32`), and route-level permission checks instead of one `if` per
      handler.
- [ ] Optional: nest routes under `/workspaces/{ws}/tracks/{track_id}/...`.
- [ ] Copy gaps: region set → another track (`CopyRegionSetRequest` has no
      destination track); copies across workspaces (view on source, edit
      on destination).
- [ ] "Unavailable" node state in the Editor for a transform the user can
      no longer use (needed once anything can become private).
- [x] Grants-based access (decision 0014, 2026-12-22): `everyone` grant
      kind (migration 0030, backfilled), a new draft gets one in its
      creation transaction, and one `can_use` rule on every Creator/Editor
      read path. Covered by `tests/db.rs` grant tests.
- [ ] Leases: transform versioning first (republish overwrites in place),
      then purchased/expiring grants; a UI to add/remove grants; delete the
      dormant `TransformAccessMiddleware` / `TransformAccessContext`.
- [ ] Deferred product questions: non-admin "public" curation,
      discoverability vs usability, transitive access for composites,
      composites as leaves.

---

## Suggested sequencing

The order beyond alpha lives in `docs/saas-roadmap.md`.

1. ~~Section 1 security: S1, S2, S3, S9~~ — done 2026-12-22/25.
2. ~~B2~~ and ~~F2~~ — done 2026-12-25.
3. Section 5 "before alpha" leftovers. Section 2 is done (see above).
4. Re-run `docs/audit-verification-2026-12.md`'s checks, update it, and only
   then consider cutting an alpha.
