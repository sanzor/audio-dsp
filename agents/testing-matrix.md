# Testing Matrix

Use the smallest test slice that covers the changed risk surface.

CI (`.github/workflows/`) runs the same `just` recipes on every push and PR: `just frontend-check`, `just backend-check`, `just db-tests` (against a Postgres service container), and `just integration`. Playwright e2e is not in CI yet; run it locally for cross-surface changes.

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
- `just db-tests` when SQL, access checks, or migrations changed: `#[sqlx::test]` tests in `backend/api/tests/db.rs`, each on a fresh database with every migration applied. Needs `DATABASE_URL` pointing at a Postgres superuser; a throwaway one works: `docker run --rm -d --name scratch-pg -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:16`, then `DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres`
- if schema changed:
  - `make migrate-info`
  - apply the migration path in a dev database
  - verify affected frontend payload expectations

## Audio runtime and playback changes

Run when changing `backend/audiolib`, `backend/player`, transform code, sinks/sources, or playback semantics.

- `cargo test -p audiolib`
- `cargo test -p player`
- add or update a deterministic test where possible
- smoke the expected control path:
  - play
  - pause
  - stop
  - seek

## Cross-surface and UI-visible changes (owned by qa-agent)

Run when a change crosses the creator/editor boundary, or when a UI change needs visual confirmation beyond `pnpm lint`/`pnpm test`.

- `cd frontend && pnpm test:e2e` — Playwright smoke coverage (`frontend/e2e/smoke.spec.ts`) plus any scenario specs for the changed flow
- `cd frontend && pnpm exec playwright test e2e/creator-publish-to-editor.spec.ts` — the Creator → Editor flow (draft, Try It, composite with a draft leaf, publish gate, publish, Editor store). `pnpm test:e2e` runs smoke only, so run this explicitly for any Creator draft/composite/publish change. Leaves `e2e-*` transforms in the dev DB.
- `cd frontend && pnpm screenshots` — automated capture into `frontend/e2e/screenshots/` for design review (see `agents/skills/capture-ui-screenshots/SKILL.md`); never take screenshots by hand
- requires the real stack: `make up-db && make migrate && make db-seed && make up-backend`, frontend dev server on `:3000` (Playwright's `webServer` starts it if not already running)

## Migration and seed changes

Run when changing `database/audio_db/migrations` or `database/seeds`.

- `just db-tests` (applies every migration to an empty database)
- `make migrate-info`
- `make db-seed`
- verify idempotency assumptions for changed seed scripts
- if rollback matters, test the down path or document why it does not

## Review baseline

Before closing a change, confirm:

- the relevant invariant in `agents/invariants.md` still holds
- at least one targeted automated test or deterministic manual validation exists
- docs were updated if the change altered architecture or workflow assumptions
