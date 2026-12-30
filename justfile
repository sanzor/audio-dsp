set shell := ["bash", "-euo", "pipefail", "-c"]
# Root .env (if present) is loaded and its variables exported to every recipe.
set dotenv-load

project_name := env_var_or_default("PROJECT_NAME", "audio-dsp")
env_path := env_var_or_default("ENV_PATH", "./.env")
env_file_flag := if path_exists(env_path) == "true" { "--env-file " + env_path } else { "" }
compose := "docker compose --project-name " + project_name + " " + env_file_flag

# Postgres connection (mirrors yml/postgres.yml defaults)
pg_user := env_var_or_default("PG_USER", "postgres")
pg_pass := env_var_or_default("PG_PASS", "postgres")
pg_host := env_var_or_default("PG_HOST", "127.0.0.1")
pg_port := env_var_or_default("PG_PORT", "5433")
pg_db := env_var_or_default("PG_DB", "audio_dsp")
export DATABASE_URL := env_var_or_default("DATABASE_URL", "postgres://" + pg_user + ":" + pg_pass + "@" + pg_host + ":" + pg_port + "/" + pg_db)

migrations_dir := "./database/audio_db/migrations"
seeds_dir := "./database/seeds"

db := "-f yml/postgres.yml"
be := "-f yml/backend.yml"
fe := "-f yml/frontend.yml"
mon := "-f yml/monitoring.yml"
all := db + " " + be + " " + fe + " " + mon

default:
  @just --list --unsorted

# ─── Project lifecycle ───────────────────────────────────────────────────────

# Check the tools this project needs; prints how to install any that are missing
[group('project')]
doctor:
  #!/usr/bin/env bash
  set -uo pipefail
  missing=0
  need() { if command -v "$1" >/dev/null 2>&1; then echo "  ok       $1"; else echo "  MISSING  $1: $2"; missing=1; fi; }
  want() { if command -v "$1" >/dev/null 2>&1; then echo "  ok       $1"; else echo "  optional $1: $2"; fi; }
  need docker  "https://docs.docker.com/engine/install/"
  need cargo   "https://rustup.rs (toolchain is pinned in backend/rust-toolchain.toml)"
  need pnpm    "Node 20+, then: corepack enable"
  need sqlx    "cargo install sqlx-cli --no-default-features --features postgres,rustls"
  need python3 "your OS package manager (used by the seed scripts)"
  want cargo-audit "cargo install cargo-audit (for just audit)"
  want gitleaks    "https://github.com/gitleaks/gitleaks/releases (for just leaks and the pre-commit hook)"
  want pre-commit  "pipx install pre-commit (git hooks)"
  if command -v docker >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then echo "  MISSING  docker daemon is not running"; missing=1; fi
  exit $missing

# First-time setup: tools check, deps, browsers, git hooks, database (migrated + seeded)
[group('project')]
setup: doctor
  cd frontend && pnpm install --frozen-lockfile </dev/null
  cd frontend && pnpm exec playwright install chromium
  cd backend && rustup target add wasm32-unknown-unknown
  if command -v pre-commit >/dev/null 2>&1; then pre-commit install; else echo "pre-commit not installed; skipping git hooks"; fi
  just up-db migrate db-seed
  @echo "Ready. Run: just dev  →  http://localhost:3000  (test@gmail.com / test)"

# Run the Playwright E2E suite: smoke + scenarios, not screenshots (needs `just dev` running)
[group('project')]
e2e *args:
  cd frontend && pnpm exec playwright test --project=smoke --project=scenarios {{args}}

# Only the fast, read-only Playwright smoke specs (needs `just dev` running)
[group('project')]
e2e-smoke *args:
  cd frontend && pnpm exec playwright test --project=smoke {{args}}

# Playwright as CI runs it: fresh throwaway DB audio_dsp_e2e, seeded, own backend + Vite (`just e2e-ci smoke scenarios`; :3080/:3000 must be free)
[group('project')]
e2e-ci *projects="smoke":
  #!/usr/bin/env bash
  set -euo pipefail
  export PG_DB="${E2E_PG_DB:-audio_dsp_e2e}"
  if [ "$PG_DB" = "{{pg_db}}" ]; then echo "E2E_PG_DB must not be the dev database ({{pg_db}})" >&2; exit 1; fi
  export DATABASE_URL="postgres://{{pg_user}}:{{pg_pass}}@{{pg_host}}:{{pg_port}}/$PG_DB"
  for port in 3080 3000; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo ":$port is in use; stop \`just dev\` first" >&2; exit 1; fi
  done
  sqlx database drop -y --database-url "$DATABASE_URL"
  sqlx database create --database-url "$DATABASE_URL"
  just migrate db-seed
  # --offline transform compiles need every workspace dependency in the cargo cache.
  (cd backend && cargo fetch && cargo build -p api)
  log="$PWD/backend/target/e2e-api.log"
  # config/ is found relative to the working directory.
  (cd backend/api && exec ../target/debug/api) >"$log" 2>&1 &
  api_pid=$!
  # The API stops on Ctrl-C (SIGINT); SIGTERM would close the port but leave it running.
  trap 'kill -INT "$api_pid" 2>/dev/null || true; wait "$api_pid" 2>/dev/null || true' EXIT
  for _ in $(seq 1 60); do
    if (exec 3<>/dev/tcp/127.0.0.1/3080) 2>/dev/null; then break; fi
    if ! kill -0 "$api_pid" 2>/dev/null; then echo "backend exited; see $log" >&2; tail -20 "$log" >&2; exit 1; fi
    sleep 1
  done
  args=()
  for p in {{projects}}; do args+=("--project=$p"); done
  cd frontend && CI=1 pnpm exec playwright test "${args[@]}"

# Stop all containers, delete the database, clear build/test output (keeps node_modules + cargo cache)
[group('project')]
teardown: clean
  rm -rf frontend/dist frontend/e2e/.results frontend/e2e/.auth frontend/playwright-report

# teardown, plus remove node_modules and the cargo build cache (back to a fresh clone)
[group('project')]
teardown-all: teardown
  rm -rf frontend/node_modules
  cd backend && cargo clean

# Start over: teardown, then setup (fresh database with seed data)
[group('project')]
reset: teardown setup

# ─── Local dev (no containers except Postgres) ───────────────────────────────

# Postgres in Docker + migrations, then backend (:3080) and frontend (:3000) as local processes; Ctrl-C stops both
[group('dev')]
dev: up-db migrate
  #!/usr/bin/env bash
  set -euo pipefail
  trap 'kill 0' EXIT
  (cd backend/api && cargo run --bin api) &
  (cd frontend && pnpm dev) &
  wait

# Backend only, as a local process (auto-reloads if cargo-watch is installed)
[group('dev')]
dev-backend:
  #!/usr/bin/env bash
  set -euo pipefail
  cd backend/api
  if command -v cargo-watch >/dev/null 2>&1; then cargo watch -x "run --bin api"; else cargo run --bin api; fi

# Frontend only (Vite dev server on :3000, proxies /api to :3080)
[group('dev')]
dev-frontend:
  cd frontend && pnpm dev

# ─── Full stack in Docker ────────────────────────────────────────────────────

# Build + start everything in containers (db, backend, frontend, monitoring)
[group('stack')]
up: up-db
  {{compose}} {{db}} {{be}} {{fe}} {{mon}} up -d --build

# Start everything without rebuilding
[group('stack')]
up-s: up-db
  {{compose}} {{db}} {{be}} {{fe}} {{mon}} up -d

# Stop + remove all containers
[group('stack')]
down:
  {{compose}} {{all}} down --remove-orphans

[group('stack')]
restart: down up

[group('stack')]
status:
  {{compose}} {{all}} ps

# down + remove volumes (deletes the database)
[group('stack')]
clean:
  {{compose}} {{all}} down -v --remove-orphans

[group('stack')]
pull:
  {{compose}} {{db}} pull

# Start Postgres and wait until healthy
[group('stack')]
up-db:
  {{compose}} {{db}} up -d --wait

[group('stack')]
up-backend:
  {{compose}} {{db}} {{be}} up -d --build backend

[group('stack')]
up-frontend:
  {{compose}} {{fe}} up -d --build frontend

# Prometheus + Grafana
[group('stack')]
up-mon:
  {{compose}} {{mon}} up -d

[group('stack')]
down-backend:
  {{compose}} {{db}} {{be}} rm -sf backend

[group('stack')]
down-frontend:
  {{compose}} {{fe}} rm -sf frontend

[group('stack')]
down-mon:
  {{compose}} {{mon}} down

[group('stack')]
restart-backend: down-backend up-backend

[group('stack')]
restart-frontend: down-frontend up-frontend

[group('stack')]
build:
  {{compose}} {{db}} {{be}} {{fe}} build backend frontend

# Tail container logs: `just logs` for all, `just logs backend` for one
[group('stack')]
logs *services:
  {{compose}} {{all}} logs -f --tail=200 {{services}}

[group('stack')]
sh-backend:
  {{compose}} {{db}} {{be}} exec backend sh

[group('stack')]
sh-frontend:
  {{compose}} {{fe}} exec frontend sh

# ─── Database ────────────────────────────────────────────────────────────────

# Apply pending sqlx migrations
[group('db')]
migrate:
  sqlx migrate run --source {{migrations_dir}} --database-url "$DATABASE_URL"

# Revert the last migration
[group('db')]
migrate-down:
  sqlx migrate revert --source {{migrations_dir}} --database-url "$DATABASE_URL"

[group('db')]
migrate-info:
  sqlx migrate info --source {{migrations_dir}} --database-url "$DATABASE_URL"

# Revert then re-apply the last migration
[group('db')]
migrate-redo: migrate-down migrate

# psql shell
[group('db')]
db-cli:
  bash ./scripts/db_psql.sh

# Idempotent dev seed data (users, workspaces, tiers, products)
[group('db')]
db-seed:
  bash ./scripts/db_seed.sh

# Write the generated sample music to samples/ as WAV files, to try uploads (the seeds don't need it)
[group('db')]
samples:
  python3 scripts/sample_audio.py

[group('db')]
db-clean-users:
  bash ./scripts/db_psql.sh -v ON_ERROR_STOP=1 -f - < {{seeds_dir}}/clean_users.sql

# Delete the tracks and transforms E2E runs leave behind (names starting e2e-, walk-, walkN-); keeps seed data
[group('db')]
db-clean-e2e:
  bash ./scripts/db_psql.sh -v ON_ERROR_STOP=1 -f - < {{seeds_dir}}/clean_e2e.sql

# Drop the database volume, start fresh, migrate + seed
[group('db')]
db-reinit: _db-drop up-db migrate db-seed

_db-drop:
  {{compose}} {{db}} down -v

# Revert ALL migrations then re-apply (keeps the volume)
[group('db')]
db-reset:
  #!/usr/bin/env bash
  set -uo pipefail
  while sqlx migrate revert --source {{migrations_dir}} --database-url "$DATABASE_URL" 2>&1 | tee /dev/stderr | grep -q "Successfully reverted"; do :; done
  just migrate

# ─── Quality gates (CI runs these) ───────────────────────────────────────────

[group('check')]
frontend-check:
  cd frontend && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build

[group('check')]
no-mod-files:
  ! find backend -path '*/src/*' -name mod.rs -print -quit | grep -q .

[group('check')]
backend-check: no-mod-files
  cd backend && cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace --all-targets

# Compiles real transforms to wasm against transform-sdk
[group('check')]
integration:
  cd backend && rustup target add wasm32-unknown-unknown && cargo test -p api --test transform_compile_pipeline -- --ignored

# Postgres-backed tests: one throwaway DB per test (DATABASE_URL must be a superuser; `just up-db` first)
[group('check')]
db-tests:
  cd backend && cargo test -p api --test db -- --ignored

# Known vulnerabilities in Rust dependencies. Each ignore is unreachable here;
# re-check the reason whenever the dependency changes:
#   RUSTSEC-2023-0071 rsa, RUSTSEC-2026-0387 crypto-bigint,
#   RUSTSEC-2026-0620 curve25519-dalek: pulled by jsonwebtoken's rust_crypto
#     backend for RSA/EC/EdDSA keys; tokens are HS256 only (token_utils.rs).
#   RUSTSEC-2026-0459 libsqlite3-sys: in Cargo.lock via sqlx's optional
#     sqlite driver, never compiled (Postgres only).
#   RUSTSEC-2026-0594 cookie 0.16 (actix-web): affects private cookie jars in
#     forking processes; no private/signed jars are used.
[group('check')]
audit:
  cd backend && cargo audit \
    --ignore RUSTSEC-2023-0071 --ignore RUSTSEC-2026-0387 --ignore RUSTSEC-2026-0620 \
    --ignore RUSTSEC-2026-0459 --ignore RUSTSEC-2026-0594

# Secrets in the tree and history, plus tracked audio (needs gitleaks on PATH)
[group('check')]
leaks:
  gitleaks git . --redact --no-banner
  ! git ls-files | grep -iE '\.(wav|mp3|flac|ogg|m4a|aiff?)$'

[group('check')]
images:
  docker build -f backend/api/Dockerfile -t audio-dsp-api:local .
  docker build -f frontend/Dockerfile -t audio-dsp-web:local frontend

[group('check')]
quality-fast: frontend-check backend-check

[group('check')]
quality: quality-fast audit integration db-tests images
