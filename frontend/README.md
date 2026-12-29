# Frontend

React + TypeScript + Vite, using pnpm. Run it with `just dev` from the repo root (or `pnpm dev` here, with the backend on :3080).

- `src/app`, `src/editor`, `src/creator`, `src/shared`: layout and import rules are in `agents/architecture.md` and `agents/ownership.md`, enforced by ESLint.
- `pnpm test`, `pnpm lint`, `pnpm build`: together they are `just frontend-check`, which CI runs.
- `e2e/`: Playwright specs; see `agents/testing-matrix.md`.
