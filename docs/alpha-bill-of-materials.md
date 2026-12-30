# Audit status by ID

What happened to every finding, so an ID in a commit, test or ticket can be
looked up. Open work and its order live in [`saas-roadmap.md`](saas-roadmap.md).

- S (security), D (deploy), F (frontend audio), A (backend audio): an internal
  audit from 2026-11-06. Its text is not in the repo; each open ID's ticket
  describes it.
- B: found while preparing the alpha. E, C: browser walk-throughs, 2026-12-25
  and 2026-12-27.
- Open rows were re-checked by reading the code on 2026-12-30.
  Closed rows carry the date they were fixed. The evidence written at the time
  is in this file's git history before 2026-12-30.

## Closed

| ID | What | Closed |
|---|---|---|
| S1 | Login checks the password (Argon2id) | 2026-12-22 |
| S2 | `/users` needs an admin token | 2026-12-22 |
| S3 | Workspace role comes from the path, not a header | 2026-12-25 |
| S4, S5 | Compiles isolated: clean env, own user, own artifact, concurrency cap | 2026-12-12 |
| S6, S7 | Graph, region and region-set queries scoped to the workspace; sources owned by the user | 2026-12-12, 2026-12-27 |
| S8 | Only access tokens authenticate | 2026-12-22 |
| S9 | Viewers can't upload | 2026-12-25 |
| D1, D2, D4, D7 | Backend container boots, chart syntax fixed, migrations on boot. The chart was never rendered (KAN-41) | 2026-12-12 |
| D3, D5, D6, D13 | Replaced by the `just`-driven CI and nginx image on this branch | 2026-12-19 |
| D9, D10 | Real compile tests in CI; `justfile` composes Postgres with the backend | 2026-12 |
| F1–F6, F9, F10 | Param order, output safety, seamless reloads, load ids, ports, stale graphs, stuck loads | by 2026-12-25 |
| A1, A2 | Upload size limit; no panics on ordinary WAVs | 2026-12-12 |
| B1, B2 | Image builds and boots; vulnerable dependencies patched, `just audit` in CI | 2026-12-19, 2026-12-25 |
| E1–E4 | Editor saves, keeps unsaved edits, runs composites, plays region sets | by 2026-12-29 |
| E6–E8, C7, C8 | Small Editor and Creator fixes, **not yet browser-checked** | 2026-12-29 |
| C1–C3, C5 | Try it: params, tone input, composite wiring; user-owned sources | 2026-12-27 |

## Open

| ID | Ticket |
|---|---|
| S10, S11 | KAN-23; websocket part goes away with KAN-43 |
| D8 | KAN-41 |
| D11 | KAN-46 |
| D12 | KAN-32 |
| F7, F17 | KAN-47 |
| F8 | KAN-31 |
| F11, F12 | KAN-51 (ABI version check: KAN-50) |
| F13 | KAN-50 |
| F14 | KAN-49; region boundaries already crossfade |
| F15, F16 | KAN-48 |
| F18 | KAN-48 (leaked contexts), KAN-50 (SDK allocations); `AudioCommandDispatcher` is gone. Cursor latency and the fixed 128 block size: accepted, no ticket |
| A3 | KAN-39 (headers), KAN-31 (ranges) |
| A4, A5, A6 | KAN-45 |
| A7 | KAN-43 |
| C4 | KAN-12 |
| C6 | KAN-13 |
| E5 | KAN-14 |
| Section E, hygiene | One Cargo workspace: done. Audio files: done. The rest: KAN-44 |
