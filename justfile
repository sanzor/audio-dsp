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

[group('db')]
db-clean-users:
  bash ./scripts/db_psql.sh -v ON_ERROR_STOP=1 -f - < {{seeds_dir}}/clean_users.sql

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

[group('check')]
images:
  docker build -f backend/api/Dockerfile -t audio-dsp-api:local .
  docker build -f frontend/Dockerfile -t audio-dsp-web:local frontend

[group('check')]
quality-fast: frontend-check backend-check

[group('check')]
quality: quality-fast audit integration db-tests images
