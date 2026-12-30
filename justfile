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

# Playwright as CI runs it: the images from `just images` on a fresh, seeded throwaway DB audio_dsp_e2e (`just e2e-ci smoke scenarios`; :3000 must be free)
[group('project')]
e2e-ci *projects="smoke":
  #!/usr/bin/env bash
  set -euo pipefail
  export PG_DB="${E2E_PG_DB:-audio_dsp_e2e}"
  if [ "$PG_DB" = "{{pg_db}}" ]; then echo "E2E_PG_DB must not be the dev database ({{pg_db}})" >&2; exit 1; fi
  export DATABASE_URL="postgres://{{pg_user}}:{{pg_pass}}@{{pg_host}}:{{pg_port}}/$PG_DB"
  if (exec 3<>"/dev/tcp/127.0.0.1/3000") 2>/dev/null; then echo ":3000 is in use; stop \`just dev\` first" >&2; exit 1; fi
  docker image inspect audio-dsp-api:local audio-dsp-web:local >/dev/null || { echo "run \`just images\` first" >&2; exit 1; }
  net=audio-dsp-e2e; api=audio-dsp-e2e-api; web=audio-dsp-e2e-web
  cleanup() {
    mkdir -p backend/target
    for c in $api $web; do docker logs $c >"backend/target/e2e-${c##*-}.log" 2>&1 || true; done
    docker rm -f $api $web >/dev/null 2>&1 || true
    docker network rm $net >/dev/null 2>&1 || true
  }
  docker rm -f $api $web >/dev/null 2>&1 || true
  docker network rm $net >/dev/null 2>&1 || true
  sqlx database drop -y --database-url "$DATABASE_URL"
  sqlx database create --database-url "$DATABASE_URL"
  trap cleanup EXIT
  docker network create $net >/dev/null
  # The API applies its embedded migrations; Postgres is reached through the host.
  docker run -d --name $api --network $net --network-alias backend \
    --add-host host.docker.internal:host-gateway \
    --env-file backend/api/dev.env -e RUN_MIGRATIONS=true \
    -e DATABASE_URL="postgres://{{pg_user}}:{{pg_pass}}@host.docker.internal:{{pg_port}}/$PG_DB" \
    audio-dsp-api:local >/dev/null
  docker run -d --name $web --network $net -p 3000:8080 audio-dsp-web:local >/dev/null
  # nginx answers 502 until the API is listening; any other answer means it is up.
  up=
  for _ in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/api/ || true)"
    if [ "$code" != 000 ] && [ "$code" != 502 ]; then up=1; break; fi
    sleep 1
  done
  if [ -z "$up" ]; then echo "the images did not start" >&2; docker logs --tail 20 $api >&2; docker logs --tail 20 $web >&2; exit 1; fi
  just db-seed
  args=()
  for p in {{projects}}; do args+=("--project=$p"); done
  (cd frontend && CI=1 E2E_EXTERNAL_STACK=1 pnpm exec playwright test "${args[@]}")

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

# ─── Deploy on this PC (images published by CI) ──────────────────────────────

deploy_compose := "docker compose --project-name audio-dsp-deploy --env-file .env.deploy -f yml/deploy.yml"

# Download and run the published images on http://localhost:8080; run again to update (`just deploy <commit SHA>` for one version)
[group('deploy')]
deploy tag="main":
  #!/usr/bin/env bash
  set -euo pipefail
  if [ ! -f .env.deploy ]; then
    (umask 077; printf 'DEPLOY_PG_PASS=%s\nDEPLOY_JWT_SECRET=%s\nDEPLOY_PORT=8080\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 32)" >.env.deploy)
    echo "Created .env.deploy (keep it: it holds the database password)"
  fi
  # The images are public. An empty Docker config avoids a broken credential helper (seen on WSL).
  anon="$(mktemp -d)"; trap 'rm -rf "$anon"' EXIT
  for image in audio-dsp audio-dsp-frontend; do DOCKER_CONFIG="$anon" docker pull -q "ghcr.io/sanzor/$image:{{tag}}"; done
  sed -i '/^DEPLOY_TAG=/d' .env.deploy
  echo "DEPLOY_TAG={{tag}}" >>.env.deploy
  {{deploy_compose}} up -d
  url="http://localhost:$(sed -n 's/^DEPLOY_PORT=//p' .env.deploy)"
  # nginx answers 502 until the API is listening.
  for _ in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$url/api/" || true)"
    if [ "$code" != 000 ] && [ "$code" != 502 ]; then echo "Running {{tag}} at $url"; exit 0; fi
    sleep 1
  done
  {{deploy_compose}} logs --tail 20 backend web >&2
  echo "the app did not start" >&2
  exit 1

# Dev users, transforms and tracks for the deployed database
[group('deploy')]
deploy-seed:
  PSQL_CONTAINER=audio-dsp-deploy-postgres-1 PG_USER=postgres PG_DB=audio_dsp bash ./scripts/db_seed.sh

[group('deploy')]
deploy-logs:
  {{deploy_compose}} logs -f --tail=200

# Stop it; the data is kept
[group('deploy')]
deploy-stop:
  {{deploy_compose}} down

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
