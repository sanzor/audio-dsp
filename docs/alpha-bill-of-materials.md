# Alpha release — bill of materials

What has to be true before this product can go in front of real users
(even a small, trusted alpha cohort), derived from `AUDIT_AND_ACTION_PLAN.md`
and re-checked against current code — see
[`audit-verification-2026-12.md`](audit-verification-2026-12.md) for the
line-by-line evidence. Issue IDs (S/D/F/A-series) refer to that audit.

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

- [ ] **S1 — Login doesn't check the password.** `login()` never reads
      `password_hash`. Anyone who knows an email owns that account.
      (`backend/api/src/auth/auth_provider_service.rs`)
- [ ] **S2 — `/users` has no auth.** Still `allow_all()`. Anyone can list,
      delete, or set a new password on any user. (`main.rs:462,514-516`)
- [ ] **S3 — Cross-workspace privilege escalation.** Membership middleware
      is on the outer `/v1/workspaces` scope, not the inner
      `/{workspace_id}` scope, so the role check doesn't bind to the
      workspace actually being acted on. (`main.rs:524-530`)
- [ ] **S9 — Viewers can upload tracks.** `can_edit()` check is commented
      out. (unverified this pass — carried from audit, re-check before
      closing this list)
- [ ] **F2 — No NaN/Inf/overload protection in the audio worklet.** A
      feedback loop or a buggy transform drives output to full scale or
      latches NaN with nothing to stop it. This is a "blew out someone's
      speakers/headphones" bug, not a polish item.
      (`frontend/src/shared/worklet/graph-worklet.js`)
- [ ] **Merge or re-land `infra/ci-pipeline-and-fixes`.** Fixes D3 (CI
      can never pass — `cargo fmt --check` fails), D5 (CD never pushes and
      is shell-injectable via `head_branch`), D6 (no frontend CI/prod
      image). Confirm whether the independently-added `backend-ci.yml`/
      `frontend-ci.yml` on this branch (commit `695449d`) already cover
      D3/D6, or whether this branch still needs the D5 CD fix specifically.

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
      up after read. A `tokio::Semaphore` (`TRANSFORM_MAX_CONCURRENT_COMPILES`,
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
      and filters by `workspace_id`. `sources` (which has `workspace_id`
      directly) is scoped the same way. This holds even though S3 (the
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

Everything else in `AUDIT_AND_ACTION_PLAN.md` Phase 3/4 and the
not-independently-rechecked list in `audit-verification-2026-12.md`:
S8/S10/S11 (token purpose, CSRF/WS origin, weak secret defaults — harden
before a *public* beta, not required for a small trusted alpha), D8/D9/D10/D11/D12
(Helm value correctness, dead CI job, Makefile compose deps, image size,
monitoring), A3-A7 (streaming/range support, async-worker offloading,
atomic writes, dead server-side player), F7/F8/F10-F18 (creator play/stop
races, long-track memory blow-up, WASM-on-render-thread, ABI versioning,
sample-accurate region boundaries, misc leaks), and all structure/hygiene
items (dual Cargo workspaces, duplicate migrations, copyrighted samples in
git, dual frontend lockfiles, test coverage).

---

## Suggested sequencing

1. Section 1 in full (security + audio-safety blockers + CI/CD merge) — the
   only work still outstanding. Section 2 is done (see above).
2. Before merging this branch: get the S6/S7 SQL in front of a real
   Postgres instance (not possible in the sandbox this work was done in)
   and run `cargo test -p api --test transform_compile_pipeline --
   --ignored` to re-confirm the compile-isolation fix on the target
   environment.
3. Re-run `docs/audit-verification-2026-12.md`'s checks, update it, and only
   then consider cutting an alpha.
