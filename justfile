set shell := ["bash", "-euo", "pipefail", "-c"]

default:
  @just --list

frontend-check:
  cd frontend && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build

no-mod-files:
  ! find backend -path '*/src/*' -name mod.rs -print -quit | grep -q .

backend-check: no-mod-files
  cd backend && cargo fmt --check && cargo clippy --workspace --all-targets && cargo test --workspace --all-targets

integration:
  cd backend && rustup target add wasm32-unknown-unknown && cargo test -p api --test transform_compile_pipeline -- --ignored

images:
  docker build -f backend/api/Dockerfile -t audio-dsp-api:local backend
  docker build -f frontend/Dockerfile -t audio-dsp-web:local frontend

quality-fast: frontend-check backend-check

quality: quality-fast integration images
