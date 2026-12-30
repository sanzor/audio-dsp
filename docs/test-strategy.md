# Test strategy: tiers, layout, CI placement

Status: proposal, 2026-12-29, branch `frontend/surface-layout`. Steps 1–9 of section 6 were implemented the same day (status per step below); sections 1–5 describe the state before that. The rules in force are in `agents/testing-matrix.md`; this file is the reasoning. Remaining: scenarios on `main` (KAN-16). Sections marked **Fact** were checked against the repo, and the timings were measured on the dev machine with a warm cargo cache. Sections marked **Recommendation** are opinion.

## 1. Inventory (Fact)

### Backend (Rust workspace, `backend/`)

`cargo test --workspace --all-targets -- --list` lists 101 tests. 37 of them are `#[ignore]`d.

| What | Where | Count | Needs | Time (warm) |
|---|---|---|---|---|
| In-crate unit tests | `api/src/**/*_tests.rs` (password, source_guard, validator, dto requests, drafts provider service) and `api/src/transform_drafts/graph_validator/tests.rs` | 45 | nothing | ~2 s |
| | `domain/src/workspace_role_tests.rs` | 3 | nothing | <1 s |
| | `transform-sdk/src/lib_tests.rs` | 2 | nothing | <1 s |
| | `actors/src/tests/audio_player_actor_test.rs` | 7 | nothing, but uses real `tokio::time::sleep` (10 s, 3 s, several 1 s) | ~10 s |
| Crate-level tests in `tests/` with no external services | `audiolib/tests/audio_transform_test.rs`, `file_read_write_test.rs` (rstest, reads and writes WAV fixtures) | 5 + 2 | filesystem | ~9 s |
| API + DB integration | `api/tests/db.rs`, a façade over `tests/db/{auth,composites,grants,migrations,publishing,sources,workspace_access}.rs` plus `fixtures.rs`. Each test is `#[sqlx::test]` + `#[ignore]` and gets one fresh database with all migrations applied. | 30 | Postgres superuser in `DATABASE_URL` | ~10 s |
| Toolchain integration | `api/tests/transform_compile_pipeline.rs`. Real `cargo build` to wasm32 plus wasmtime introspection. All tests `#[ignore]`. | 7 | rustup wasm32 target, transform-sdk, network for crates on a cold cache | not measured. Cold in CI because its target dir (`$TMP/audio-dsp-test-cargo-target`) is not cached |

`cargo test --workspace --all-targets` (non-ignored only) takes about 23 s warm. The actor sleeps and the WAV I/O account for most of that.

How the DB tests build the app (Fact):
- Each file builds its own `actix_web::test::init_service(App::new()...)`. It registers only the app_data structs and scopes it needs, with real handlers, services and Postgres providers.
- JWT is replaced by a `wrap_fn` that turns an `x-test-user` header into a `JwtContext`. Copies of this live in `fixtures.rs` (`call_with_body`), `sources.rs` and `workspace_access.rs`. `composites.rs` had its own inline copy when this was written (it is being edited right now). `auth.rs` is the exception: it uses the real `JwtAuthMiddleware` on a stand-in `/protected` route.
- `workspace_access.rs` reproduces the scope nesting in `main.rs` by hand, with the comment "Same nesting as main.rs: membership wraps the `/{workspace_id}` scope". Nothing enforces that the two match.
- Service graphs are also built by hand in each file: `drafts_app_data`, `auth_app_data`, and an inline `TracksAppData`.

### Frontend (`frontend/`)

| What | Where | Count | Needs | Time |
|---|---|---|---|---|
| Vitest unit tests | `src/**/*.test.ts(x)` next to the code. 20 files: creator/domain (7), creator playback/state (2), editor/audio pipeline and transport (6), editor canvas (4), shared/worklet (2). Environment `node`, no jsdom. Mostly pure functions. `canvas-toolbar.test.tsx` calls a hook-free component directly; `useResetFromSavedGraph.test.ts` tests hook logic without a DOM. | 130 | nothing | ~3 s (`vitest run`, 4.7 s wall) |
| Playwright E2E | `e2e/auth.setup.ts` (logs in as the seeded `test@gmail.com`), `smoke.spec.ts` (2 tests), `creator-publish-to-editor.spec.ts` (1 serial scenario: author, real compile, composite, publish, Editor store, worklet RMS probe) | 4 | Postgres, migrations, seed, backend on :3080 with a working wasm toolchain, Vite on :3000 (Playwright's `webServer` starts Vite only) | not measured |
| Screenshot capture | `e2e/screenshots.spec.ts` | 3 | same as E2E | — (a tool, not a test) |

Quirks (Fact):
- `just e2e` runs `--project=chromium`, which has no `testMatch`, so it also runs `screenshots.spec.ts` and rewrites PNGs.
- `pnpm test:e2e` runs `smoke.spec.ts` only.
- The scenario spec writes `e2e-*` transforms into the dev DB. Published transforms cannot be deleted through the API, so they accumulate.
- The specs use fixed `waitForTimeout` calls (150 to 800 ms, 5 places). This is a flakiness risk.

### How tests run today (Fact)

- `just frontend-check`: install, eslint, vitest, `tsc -b` + `vite build`.
- `just backend-check`: no-mod-files, `cargo fmt --check`, `clippy -D warnings`, and `cargo test --workspace --all-targets` (non-ignored).
- `just db-tests`: `cargo test -p api --test db -- --ignored`.
- `just integration`: `--test transform_compile_pipeline -- --ignored`.
- `just audit` and `just images` exist as recipes.
- `quality-fast` runs frontend + backend checks. `quality` runs everything above.
- `just e2e` assumes `just dev` is already running.
- CI (`.github/workflows/ci.yml`) runs on every push, nightly and on `workflow_dispatch`, and calls:
  - `frontend-ci.yml`: `just frontend-check`.
  - `backend-ci.yml`: one job with a `services: postgres:16` container that runs `backend-check`, `audit`, `db-tests`, `integration`. Caches with `Swatinem/rust-cache`.
  - `images-ci.yml`, after those pass, not on branch pushes: builds both images once, runs Playwright against them, and on a push to `main` pushes the same images to GHCR.
- A `quality` job gates on all of them. E2E `smoke` blocks the push; `scenarios` are informational (KAN-16).
- Deploying is separate and never builds: `just deploy` runs the images CI pushed on the local PC. No hosted environment or CD workflow yet (KAN-22).
- `.pre-commit-config.yaml` runs `cargo fmt` (auto-fix, never blocks), `cargo clippy --workspace --all-targets` (no `-D warnings`, so warnings never block), and `cargo check` (redundant after clippy). It runs no frontend hooks and no tests.

## 2. Tiers (Recommendation)

Use the same names Adrian knows from .NET. The tier depends on what a test needs to run, not on which folder it sits in.

| Tier | Definition | This repo | .NET analogue |
|---|---|---|---|
| **Static** | No execution | fmt, clippy, eslint, `tsc -b`, no-mod-files | analyzers, `dotnet format` |
| **Unit** | In-process, no network, DB, compiler subprocess or browser. Deterministic and fast. | Rust in-crate `*_tests.rs`, `audiolib/tests/*` (filesystem fixtures only), all vitest | xUnit with mocks |
| **Integration: API + DB** | Real HTTP handler stack in-process (actix test service, no socket) against a real, disposable Postgres | `api/tests/db.rs` | `WebApplicationFactory<Program>` + Testcontainers |
| **Integration: toolchain** | Real external process the product depends on | `transform_compile_pipeline.rs` (cargo + wasm32 + wasmtime) | tests that shell out to a real tool |
| **E2E** | Full stack over real sockets, through a browser | Playwright `smoke` + `scenarios` | Playwright/Selenium against a deployed app |
| **Post-deploy smoke** (later) | `smoke` against a deployed environment | none yet; reuse `smoke.spec.ts` with `baseURL` from env | same |

### Where the "actix app with a few routes + real DB" tests sit

They are integration tests of the HTTP + DB slice, not unit tests. They exercise real routing, extractors, handlers, services, SQL, migrations and the access checks. Rust lets you build that slice in-process without starting a server, which is why they look small.

There is one real difference from `WebApplicationFactory`. That boots the real `Program` pipeline, while these tests hand-assemble a partial `App`. Two things can drift without any test failing:
1. Middleware order and scope nesting. Membership has to wrap `/{workspace_id}`, not `/v1/workspaces`. This is the S3 bug class. Today only a comment keeps the test and `main.rs` in sync.
2. Which middleware applies to a route at all. JWT is replaced by `x-test-user` everywhere except `auth.rs`. A route accidentally registered outside the `jwt_middleware` scope in `main.rs` would still pass every test.

**Recommendation: mount the real route tree from a shared builder.** It is feasible: `main.rs::start_server` is wiring only, and every type it uses is already `pub` in the `api` lib crate.
- Add `api/src/app.rs` (plus `app/` children if it grows) with:
  - `AppDeps::build(pool: PgPool, settings: AppSettings) -> AppDeps`. This is the provider/service graph and the `*AppData` structs currently built in `start_server`. `AppSettings` carries what `start_server` now reads from env inline (the `BuildJobConfig` fields, `CompileUser`, fuel limit, upload limit). Env parsing moves to `config.rs`.
  - `pub fn configure(cfg: &mut web::ServiceConfig, deps: &AppDeps)`. It registers every `app_data` (including `PayloadConfig`) and every scope with its `JwtAuthMiddleware`, `MembershipMiddleware` and `PermissionsContextMiddleware` wrapping, exactly as now.
- `main.rs` keeps the `HttpServer`, CORS and `TracingLogger`: `App::new().wrap(cors).wrap(TracingLogger::default()).configure(|c| api::app::configure(c, &deps))`. Actix `ServiceConfig` cannot `wrap` at the root, so these two stay in `main.rs`. Neither carries auth.
- Tests get `test_app(pool)` returning `init_service(App::new().configure(|c| configure(c, &AppDeps::build(pool, AppSettings::for_tests()))))`. `for_tests()` sets a dummy compiler config, like `drafts_app_data` does today.
- Auth in tests uses the real JWT middleware. Add a helper `bearer(user_id)` that mints a token with `JwtProviderService` (`JWT_SECRET` set once, as `auth.rs` already does) and drop `x-test-user`. A `wrap_fn` stand-in is then needed nowhere, and the tests prove that each route is actually protected.
- Keep a hand-built partial app only when a test isolates one middleware on purpose (e.g. `auth.rs`'s `/protected`), and say so in a comment.

Cost: one refactor of `main.rs`, about 300 lines moved, no behaviour change. Tests get shorter. Building all app_data for every test is cheap because the providers just hold a pool clone.

### Shared test setup

`tests/db/fixtures.rs` already holds seed helpers (`insert_users`, `saved_primitive_draft*`, request builders) and an app factory for `/draft_transforms`. Other files build their own app and JWT stand-in. **Recommendation:**
- Split `fixtures.rs` by role (one module per file, no `mod.rs`):
  - `tests/db/support.rs`: the façade.
  - `tests/db/support/app.rs`: `test_app`, `bearer`, `call`/`call_with_body`.
  - `tests/db/support/seed.rs`: users, drafts, workspaces, tracks.
- Declare it in `db.rs` like the other areas.
- Seed through SQL or providers, never through other HTTP endpoints, unless the test is about that flow.
- If a second integration binary ever needs the same helpers, move them into a `test-support` dev-dependency crate in the workspace. Not needed yet.

## 3. Layout and naming (Recommendation)

Backend (keeps `agents/rust-conventions.md`: tests in their own file, façades, no `mod.rs`):
- Unit: `foo.rs` + `foo_tests.rs`, declared with `#[cfg(test)] #[path = "foo_tests.rs"] mod foo_tests;`.
  - `graph_validator/tests.rs` and `actors/src/tests/` predate the convention. Rename them when they are next touched; this is not urgent.
- Crate-level tests that need nothing external stay in `<crate>/tests/*.rs` (audiolib) and count as unit.
- Integration: one test binary per tier in `api/tests/`:
  - `db.rs` + `db/*.rs` + `db/support/*.rs`: API + DB.
  - `transform_compile_pipeline.rs`: toolchain.
  - Do not add a new binary per area. Each binary links the whole `api` crate (slow link), so new areas become new files under `db/`.
- E2E is cross-surface and stays in `frontend/e2e/`. Owned by qa-agent.

Frontend:
- Unit: keep `*.test.ts(x)` next to the code. Pure domain/pipeline tests stay in the `node` environment.
- When a test needs a DOM (React Testing Library, real hooks), name it `*.dom.test.tsx` and add a vitest `test.projects` entry with `environment: 'jsdom'` for that glob. Not needed today.
- E2E files:
  - `e2e/smoke/*.spec.ts`: fast, read-only. Must pass against any environment.
  - `e2e/scenarios/*.spec.ts`: they write data.
  - `e2e/tools/screenshots.spec.ts`: never in a test run.
  - `auth.setup.ts` stays at the root.

## 4. Selecting tiers (Recommendation)

Rust:
- Keep `#[ignore]` on anything that needs an external service, so plain `cargo test` (and `backend-check`) stays hermetic on a fresh clone.
- Select the tier by test binary: `--test db -- --ignored`, `--test transform_compile_pipeline -- --ignored`. This is what the `just` recipes already do.
- Do not use cargo features for tiers. They cause rebuilds, and clippy `--all-targets` would stop seeing feature-gated code.
- Optional later: `cargo-nextest`. Add a `backend/.config/nextest.toml` with:
  - a `ci` profile: `retries = 1` only for `binary(db) | binary(transform_compile_pipeline)`, `slow-timeout`, JUnit output for the Actions UI.
  - filters like `-E 'binary(db)' --run-ignored only`.
  - sqlx::test works under nextest.
  - Worth it when the suite gets slower or flakes need retry reporting. It is not worth it at today's ~45 s total.

Frontend:
- Vitest: one project now. Add a `dom` project when the first jsdom test lands. Use `vitest --project unit` to select.
- Playwright: replace the single `chromium` project with projects that depend on `setup`:
  - `smoke` (`testMatch: /smoke\/.*\.spec\.ts/`)
  - `scenarios` (`/scenarios\/.*/`)
  - `screenshots` (`/tools\/.*/`). Run explicitly only.
- Then:
  - `just e2e` runs `--project=smoke --project=scenarios`.
  - `just e2e-smoke` runs `--project=smoke`.
  - `pnpm screenshots` runs `--project=screenshots`.
- This fixes the current bug where `just e2e` rewrites screenshots.
- Use the `@quarantine` tag plus `grepInvert` in CI to park a flaky test explicitly instead of deleting or retrying it forever.

## 5. CI/CD placement (Recommendation)

Sized for one developer: few required checks, fast feedback on push, heavy work on main, nightly or on demand.

| Trigger | Runs | Budget | Notes |
|---|---|---|---|
| pre-commit (local) | `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `pnpm lint` (frontend files changed) | <30 s warm | Drop the redundant `cargo check` hook. Make clippy match CI (`-D warnings`) so the hook and CI agree. No tests: they belong in pre-push or CI. |
| pre-push (local, optional) | `cargo test --workspace` (unit) + `pnpm test` | <40 s | Opt-in via `pre-commit install --hook-type pre-push`. |
| every push / PR (CI, required) | Static + Unit + Integration API+DB + Integration toolchain + image builds: what CI does today | ~10 to 15 min cold, less warm | Keep. The backend job is serial on purpose: one compile is shared by clippy, the tests and db-tests. |
| every push / PR (CI, required) | **New:** E2E `smoke` against a disposable stack | +5 to 8 min | See the job shape below. Smoke is cheap and catches "app does not boot / login broken". |
| push to `main` (CI) | everything above + E2E `scenarios` | +10 min (real wasm compile) | Remove `continue-on-error` from the scenarios step in `images-ci.yml`: the full E2E is then the pre-deploy gate. |
| nightly `schedule` + `workflow_dispatch` | `just audit`, E2E `scenarios`, full `quality` on `main` | n/a | Advisories appear without code changes, so audit belongs on a schedule. Keep it on PRs only if `Cargo.lock` changed (`paths:` filter, or keep it as is; it is cheap). |
| after deploy (when Helm/staging exists) | E2E `smoke` with `BASE_URL=<staging>` | <2 min | Read-only specs only. Never run `scenarios` against shared environments. |

E2E job shape (GitHub Actions):
- `services: postgres:16`, as in `backend-ci.yml`.
- Then `just migrate db-seed`.
- Build and start the backend natively in the background: `cargo build -p api` then run `target/debug/api` with `DATABASE_URL`, `JWT_SECRET` and the `APP__TRANSFORMS__*` env vars (the `transforms` config section). Wait on `:3080`.
- Install the pnpm deps and `playwright install --with-deps chromium` (cache `~/.cache/ms-playwright`).
- Run `pnpm exec playwright test --project=smoke`. CI sets `reuseExistingServer: false`, so Playwright starts Vite itself.
- Reuse `Swatinem/rust-cache`. Also cache the transform compile target dir (`APP__TRANSFORMS__BUILD__CARGO_TARGET_DIR`), otherwise every scenario run compiles transform-sdk from scratch.
- On failure, upload `frontend/playwright-report` and `frontend/e2e/.results` (traces) as artifacts.
- Superseded 2026-12-30: CI runs the built API and web images instead of a native backend and Vite (`images-ci.yml`), so what is tested is what is pushed.

Test data:
- CI: the Postgres service is disposable, so nothing accumulates.
- Local:
  - DB tests already use throwaway `_sqlx_test_*` databases.
  - E2E writes into the dev DB. Add `database/seeds/clean_e2e.sql` and a `just db-clean-e2e` recipe that deletes `e2e-%` rows, or use `just db-reinit` when it gets noisy.
  - Later, if needed: make the Vite proxy target (`VITE_API_TARGET`) and backend `PORT` configurable. A `just e2e-isolated` could then run a second stack against an `audio_dsp_e2e` database without stopping `just dev`.

Flakiness:
- Playwright already has `retries: 2` in CI, `forbidOnly` and trace-on-failure.
- Replace `waitForTimeout` with `expect.poll` or a waited-for locator or state.
- In `actors`, use `tokio::time::pause()` (start_paused) instead of real sleeps. That removes about 10 s and a timing race.
- DB tests are isolated per database and should not flake. The one shared-state hazard is `std::env::set_var("JWT_SECRET")` in tests (process-global, and `unsafe` in edition 2024). Set it once, e.g. in the `support::app` helper behind a `OnceLock`.
- Rule: a flaky test is quarantined (tagged and tracked) within a day, never silently retried for good.

## 6. Migration plan (ordered, small steps)

1. **Playwright projects + folders.** **Done.** `smoke`/`scenarios`/`screenshots` projects; the old single scenario is split into three self-contained specs (`creator-primitive`, `creator-composite-publish`, `editor-runs-published-composite`) with the plumbing in `e2e/support/`. Also fixed `db_seed_transforms.py`: on a database seeded after migration 0030 the catalog had no `everyone` grant, so the STORE was empty on any fresh DB (CI included).
   - Move the specs into `e2e/smoke/`, `e2e/scenarios/` and `e2e/tools/`, and add the `smoke`, `scenarios` and `screenshots` projects.
   - justfile: `e2e` runs smoke + scenarios, add `e2e-smoke`. package.json: `test:e2e` runs `--project=smoke`, `screenshots` runs `--project=screenshots`.
   - Update `agents/testing-matrix.md`.
2. **pre-commit alignment.** **Done.** Plus an opt-in pre-push hook (`cargo test --workspace` + `pnpm test`); config validated with `pre-commit validate-config`. Clippy gets `-D warnings`, fmt becomes `--check`, remove the `cargo check` hook, add a `pnpm lint` hook scoped to `frontend/`. No CI change.
3. **Local E2E data cleanup.** **Done.** Deletes `e2e-*`/`walk-*`/`walkN-*` tracks and transforms, keeping any transform a remaining graph or composite still uses. Tried on a throwaway database only, not on the dev DB. Add `database/seeds/clean_e2e.sql` and a `just db-clean-e2e` recipe. No CI change.
4. **`api::app` builder.** **Done.** `api/src/app.rs` (+ `app/app_deps.rs`, `app/app_settings.rs`, `app/routes.rs`); env parsing in `config::load_app_settings`, read at the same point of startup as before.
   - Extract `AppDeps`, `AppSettings` and `configure` from `main.rs`, and move env parsing into `config.rs`.
   - `main.rs` uses them.
   - No test or CI change yet; `just backend-check` and `just db-tests` must stay green.
5. **Shared test app.** **Done.** `tests/db/support.rs` + `support/{app,requests,seed}.rs`; every DB test goes through the real route tree with real tokens, no `x-test-user` left. `auth.rs` uses `GET /v1/me/bootstrap` instead of a stand-in `/protected` route.
   - Add `tests/db/support{,/app,/seed}.rs` with `test_app`, `bearer` and the seed helpers.
   - Migrate one file at a time (start with `workspace_access.rs`, the S3 case), deleting each `x-test-user` stand-in.
   - Fold `fixtures.rs` into `support/` last. This waits until the current edits to `fixtures.rs`, `composites.rs` and `grants.rs` have landed.
6. **E2E smoke in CI.** **Done, green on Actions since 2026-12-29.** `.github/workflows/e2e-ci.yml` + `just e2e-ci` (fresh `audio_dsp_e2e` database each run); actionlint clean; `just e2e-ci smoke scenarios` passes locally, also with a cold transform target dir.
   - Add an `e2e-ci.yml` reusable workflow (Postgres service, migrate, seed, native backend, Playwright smoke, artifact upload) and call it from `ci.yml`.
   - Add a `just e2e-ci` recipe so local and CI run the same thing.
   - Add it to the `quality` job's `needs`.
7. **Scenarios on main + pre-deploy gate.** **Done, not yet run on Actions.** `ci.yml` passes `projects: smoke scenarios` on main, `workflow_dispatch` and schedule; transform target dir cached with `actions/cache`.
   - Same workflow with an input `project: scenarios`, run when `github.ref == 'refs/heads/main'` and on `workflow_dispatch`.
   - 2026-12-30: E2E now runs against the built images (`images-ci.yml`, was `e2e-ci.yml`). `smoke` blocks the push to GHCR, `scenarios` don't yet.
   - Cache the transform target dir.
8. **Nightly.** **Done, not yet run on Actions.** `schedule:` in `ci.yml` (03:00 UTC) runs the whole pipeline, `just audit` and scenarios included; the concurrency group includes the event so it can't cancel a push run. `schedule:` cron in `ci.yml` (or a small `nightly.yml`) running `just audit` and E2E scenarios on `main`.
9. **Determinism fixes, as touched:** **Done.** `actors` tests on paused time (~10 s to ~0.01 s); no `waitForTimeout` left in `frontend/e2e/`; `graph_validator/validator_tests.rs`, `actors/src/audio_player_actor_tests.rs` + `actors/src/test_support/`. paused tokio time in `actors`, remove `waitForTimeout`, rename `graph_validator/tests.rs` and `actors/src/tests/` to the `*_tests.rs` convention.
10. **Optional: nextest.** **Not done** (skipped on purpose). Add `.config/nextest.toml` with a `ci` profile and switch `db-tests`/`integration` to `cargo nextest run`, only once the suite is slow or flaky enough to need it.
