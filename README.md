Digital Audio Workstation (DAW) SaaS platform with Rust (Kameo actors, Tokio, Actix) and a React editor supporting:
- track management
- streaming audio files
- applying digital transforms on tracks

Architecture at a glance:

- transform creators author transform code in the creator surface
- the backend compiles a transform to WASM when its draft is saved
- the creator publishes a saved draft to make it usable in the editor
- the editor may fetch and cache published transform binaries for local runtime use
- artists use the editor surface to compose region-level transform graphs
- published transform chains execute on the frontend through an audio worklet pipeline

Open work and its order: [`docs/saas-roadmap.md`](docs/saas-roadmap.md).

# Setup and teardown
Needs [just](https://github.com/casey/just) (`cargo install just`). `just` lists every recipe.

- `just doctor`: checks the tools (docker, cargo, pnpm, sqlx-cli, python3) and says how to install what's missing
- `just setup`: first-time setup: frontend deps, Playwright's Chromium, the wasm target, git hooks (if pre-commit is installed), Postgres migrated and seeded
- `just teardown`: stops all containers, deletes the database, clears build and test output
- `just teardown-all`: also removes `node_modules` and the cargo build cache
- `just reset`: teardown, then setup (fresh seeded database)

# Local dev
- `just dev`: Postgres in Docker plus migrations, then backend and frontend as local processes (Ctrl-C stops both)
- `just e2e`: Playwright smoke + scenario specs against the running `just dev` stack (extra args go to Playwright, e.g. `just e2e creator-publish`); screenshots are separate (`cd frontend && pnpm screenshots`)
- `just e2e-smoke`: only the fast, read-only smoke specs
- `just e2e-ci`: E2E the way CI runs it, against the images from `just images`, on a fresh throwaway `audio_dsp_e2e` database (`just e2e-ci smoke scenarios` for the full set; stop `just dev` first)
- `just db-clean-e2e`: deletes the `e2e-*`/`walk-*` tracks and transforms E2E runs leave in the dev database (seed data is kept)
- `just samples`: writes generated, copyright-free music to `samples/` for trying uploads
- `just db-seed`: dev users, workspaces, transforms, tracks and sources, including three generated songs and four loops (logins `test@gmail.com` / `test`, `admin@gmail.com` / `admin`)
- `just up`: everything in Docker instead (slower; rebuild on each change)

# Running it on this PC
Runs the images CI published from `main`, not the working tree, next to the dev stack with its own database.
- `just deploy`: the latest images, on `http://localhost:8080` (this PC only). Run it again to update; data is kept
- `just deploy <commit SHA>`: a specific version. An older version won't start if the database already has newer migrations
- `just deploy-seed`: the dev users (with their weak passwords), transforms and tracks, for trying it out
- `just deploy-logs`: logs, including sign-up verification links (no emails are sent yet)
- `just deploy-stop`: stops it, keeps the data
- `.env.deploy` holds the generated secrets: keep it, the database password is in it

# URLs
- Frontend: `http://localhost:3000`
- Backend: `http://localhost:3080`
- API docs (Swagger UI): `http://localhost:3080/docs`
- Prometheus: `http://localhost:9090` (or `PROMETHEUS_PORT`)
- Grafana: `http://localhost:3001` (or `GRAFANA_PORT`, default login `admin/admin`)

# Local dev (manual)
- Backend: `cargo run -p api` (from `./backend`)
- Frontend: `pnpm install && pnpm dev` (from `./frontend`)
