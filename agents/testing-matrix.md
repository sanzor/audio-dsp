# Testing Matrix

Use the smallest test slice that covers the changed risk surface.

CI (`.github/workflows/`) runs the same `just` recipes as local. Every push: `just frontend-check`, `just backend-check`, `just audit`, `just db-tests` (against a Postgres service container), `just integration`, and `just leaks`. Pushes to `main`, manual runs and the nightly schedule then run `just images`, `just e2e-ci smoke` and `just e2e-ci scenarios` (Playwright against those images). Smoke is part of the `quality` gate; the scenarios are informational until they are green on `main` (KAN-16). A push to `main` pushes the tested images to GHCR. `just deploy` runs those images on the local PC; there is no hosted environment or CD workflow yet (KAN-22). Tiers and the reasoning are in `docs/test-strategy.md`.

## Frontend graph and state changes

Run when changing React Flow nodes, Zustand stores, orchestration hooks, selectors, or playback UI wiring.

- `cd frontend && pnpm test`
- `cd frontend && pnpm lint`
- manual smoke:
  - create or edit tracks/regions if relevant
  - verify node interactions remain responsive
  - verify playback UI still cleans up resources correctly

## Backend API and persistence changes

Run when changing `backend/api`, `backend/domain`, DTOs, or database-facing services.

- `just backend-check` (fmt, `cargo clippy -- -D warnings`, `cargo test`, no `mod.rs`)
- `just db-tests` when SQL, access checks, routes, middleware or migrations changed: `#[sqlx::test]` tests in `backend/api/tests/db.rs`, each on a fresh database with every migration applied. They mount the real route tree (`api::app::configure`, shared with `main.rs`) and authenticate with real JWT tokens (`tests/db/support/app.rs`: `test_app`, `bearer`, `call`), so a route mounted outside its auth or membership scope fails a test. Add new areas as files under `tests/db/`, not new test binaries. Needs `DATABASE_URL` pointing at a Postgres superuser; a throwaway one works: `docker run --rm -d --name scratch-pg -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:16`, then `DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres`
- if schema changed:
  - `just migrate-info`
  - apply the migration path in a dev database
  - verify affected frontend payload expectations

## Audio runtime and playback changes

Run when changing `backend/audiolib`, `backend/player`, transform code, sinks/sources, or playback semantics.

- `cargo test -p audiolib`
- `cargo test -p player`
- `cargo test -p actors` (actor tests run on paused tokio time, `#[tokio::test(start_paused = true)]`: sleeps advance instantly, so never rely on wall-clock timing there)
- add or update a deterministic test where possible
- smoke the expected control path:
  - play
  - pause
  - stop
  - seek

## Cross-surface and UI-visible changes (owned by qa-agent)

Run when a change crosses the creator/editor boundary, or when a UI change needs visual confirmation beyond `pnpm lint`/`pnpm test`.

Playwright specs are split by project (`frontend/playwright.config.ts`): `e2e/smoke/` (fast, read-only, safe against any environment), `e2e/scenarios/` (full flows that write `e2e-*` data; each spec makes its own data through `e2e/support/api.ts`), `e2e/tools/` (screenshot capture, never in a test run). Shared plumbing lives in `e2e/support/`.

- `just e2e-smoke` — smoke only (also `cd frontend && pnpm test:e2e`)
- `just e2e` — smoke + scenarios against the running `just dev` stack. Run it for any Creator draft/composite/publish change or Editor graph/playback change: `scenarios/creator-primitive.spec.ts` (save compiles, Try It), `scenarios/creator-composite-publish.spec.ts` (composite with a draft + store leaf, publish gate, publish, Editor store), `scenarios/editor-runs-published-composite.spec.ts` (E3: published composite audible in a region graph). Leaves `e2e-*` transforms in the dev DB; `just db-clean-e2e` removes them.
- `just e2e-ci [smoke scenarios]` — what CI runs: a fresh `audio_dsp_e2e` database on the same Postgres, migrated and seeded, with the images from `just images` serving on `:3000` (run that first, stop `just dev`). Doesn't touch the dev database.
- `cd frontend && pnpm screenshots` — automated capture into `frontend/e2e/screenshots/` for design review (see `agents/skills/capture-ui-screenshots/SKILL.md`); never take screenshots by hand
- `just e2e`/`pnpm screenshots` require the real stack: `just dev` (or `just up-db migrate db-seed up-backend`), frontend dev server on `:3000` (Playwright's `webServer` starts it if not already running)
- No fixed `waitForTimeout` in specs: wait for a state (`expect.poll`, a locator, `support/canvas.ts` `waitForStableViewport`, `support/levels.ts` `expectSustainedOutput`).

## Migration and seed changes

Run when changing `database/audio_db/migrations` or `database/seeds`.

- `just db-tests` (applies every migration to an empty database)
- `just migrate-info`
- `just db-seed`
- verify idempotency assumptions for changed seed scripts
- if rollback matters, test the down path or document why it does not

## Review baseline

Before closing a change, confirm:

- the relevant invariant in `agents/invariants.md` still holds
- at least one targeted automated test or deterministic manual validation exists
- docs were updated if the change altered architecture or workflow assumptions
