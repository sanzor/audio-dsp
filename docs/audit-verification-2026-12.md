# Audit re-verification — 2026-12-12

Checked against `frontend/surface-layout` @ `5f62be0`, which descends from
`editor/audio-runtime-correctness` ← `editor/worklet-stereo-and-fault-isolation`.
IDs are from `AUDIT_AND_ACTION_PLAN.md` (2026-11-06), which supersedes
`CODEBASE_REVIEW.md` (2026-11-05).

**Update, same day:** everything the BOM's Section 2 ("required for a real
alpha") called out — S4/S5, D4, D1/D2, D7, S6/S7, A1, A2, the
recording-tap-disconnect merge, and CORS-from-config — was implemented in
this working tree after this doc's first pass below was written. The
per-item entries below are left as they were *at the time of the first
pass* (so the "STILL OPEN"/"partially addressed" framing for those specific
items is now stale); see `alpha-bill-of-materials.md` Section 2 for the
current, correct status and what verified it (tests, `clippy`, `fmt`,
`tsc`, `eslint`). Section 1's blockers (S1, S2, S3, F2, the
`infra/ci-pipeline-and-fixes` merge) are genuinely still open.

**Why this doc exists:** commit messages and branch names claim fixes. Some
are true, some only partially true, and two entire branches with real fixes
on them were never merged into the branch this repo is currently on. Don't
trust the claim — this file records what was actually grepped/read in code.

## Branch lineage (important — read this first)

Five branches exist with audit-related work. Only some are ancestors of
the current `frontend/surface-layout`:

| Branch | Ancestor of current HEAD? | What it has |
|---|---|---|
| `editor/worklet-stereo-and-fault-isolation` | **Yes** | stereo fix, transform-trap catching, JS hot-path allocation fix (pre-dates the 2026-11-06 audit; audit already counted these as done) |
| `editor/audio-runtime-correctness` | **Yes** | F1, F3, F4, F5, F6, F9 (param order, seamless swap, graph lifecycle, port mapping, request/load ids) |
| `infra/ci-pipeline-and-fixes` | **No** | D3, D5, D6 fixes (cargo fmt, CD push/injection, frontend CI+nginx image) — per `AUDIT_AND_ACTION_PLAN.md` item D13. Some CI work was *independently* re-implemented on the current branch (`backend-ci.yml`/`frontend-ci.yml` via commit `695449d`), but it is not the same code and hasn't been checked for the specific D3/D5/D6 fixes this branch has. |
| `creator/fix-recording-tap-disconnect` | **No** | fixes the creator recording-tap disconnect bug (related to F17) — single commit `22e0ab3`, never merged anywhere |
| `origin/fix-auth` | No — unrelated history | Dated 2025-10-20, no merge-base with `main`. Orphaned/stale, predates the current architecture entirely. Do not treat this as "auth was worked on and we should check it" — it's not reachable from anything live. |

**Action implied:** before claiming S-series security fixes or D3/D5/D6 are
done anywhere in the live tree, check whether `infra/ci-pipeline-and-fixes`
and `creator/fix-recording-tap-disconnect` still need to be merged forward,
or whether their changes were superseded/reimplemented. They were not as of
this check.

## Confirmed FIXED (re-verified in code, not just by commit message)

| ID | Item | Evidence |
|---|---|---|
| CODEBASE_REVIEW #4 | Stereo channel loss | pre-audit, `60bf510` |
| F2 (partial) | Transform panic silences playback forever | pre-audit, `60bf510` catches traps |
| CODEBASE_REVIEW #6 | Per-block buffer allocation in JS hot path | pre-audit, `60bf510` |
| F1 | Param order scrambled after reload | `frontend/src/shared/worklet/GraphCompiler.ts:71-73` — `orderedParamsForTransform` sorts by `param_order`, not `Object.values()` |
| F4 / F9 | No request/load ids, stale errors mis-attributed | `frontend/src/shared/worklet/graph-worklet.js` — `loadId` threaded through `SET_GRAPH`/`GRAPH_READY`/`MODULE_ERROR`/`GRAPH_LOAD_FAILED`/`RUNTIME_ERROR` |
| F3 | Graph reload goes dry, double-compiles on param edit | commit `317a558` "apply param edits in place and keep the old graph running during reloads" |
| F6 | Stale graph survives track/region switch | commit `81f6614` "clear the worklet graph on selection switch and gate sends by graph id" |
| F5 | Sidechain/multi-input ports hard-coded to port 0 | `buildRuntimeGraph.ts:61` now does `parsePortHandle(edge.targetHandle, "in")`, not a hard-coded `0` |
| S4 (upgraded) | Compile leaks server secrets | `backend/api/src/transform_drafts/processor/build_job.rs:191-210` — `env_clear()` + explicit allowlist **and** `command.uid(user.uid).gid(user.gid)` (runs as an unprivileged per-job user). This is further along than the audit's "still open: same-uid file reads" note — worth a fresh pass to confirm job-dir isolation (S5) before fully closing, but the attack surface the audit described is substantially reduced. |

## Confirmed STILL OPEN (re-verified in code)

| ID | Item | Evidence |
|---|---|---|
| S1 | Login never verifies password | **Fixed 2026-12-22** — Argon2id hashing + `verify_credentials` on login; see BOM Section 1. (Was: `login()` looked up the user by email and issued a token without reading `password_hash`.) |
| S2 | `/users` has no auth | `backend/api/src/main.rs:514-516` — scope still wrapped with `PermissionsContextMiddleware::allow_all()` (`main.rs:462`) |
| S3 | Cross-workspace privilege escalation | `backend/api/src/main.rs:524-530` — `membership_middleware` is still wrapped on the outer `/v1/workspaces` scope; the inner `web::scope("/{workspace_id}")` at line 530 has no middleware of its own. Exact bug the audit described, unchanged. |
| D4 | Helm chart can't render | `helm/rust-api/templates/_helpers.tpl` — `{{-define`, `{{ -define "rust-api.fkyou"}}`, `{{ - end -}}` all still present verbatim |
| F2 | No NaN/Inf/overload protection | `frontend/src/shared/worklet/graph-worklet.js` — no `isFinite`/`NaN`/clamp/limiter anywhere in the file. **Still the top audio-safety gap**: a feedback loop or buggy transform will blast full-scale audio or latch NaN state, and nothing in Phase 2's other fixes touches this. |

## Partially addressed — needs a closer look before marking done

| ID | Item | Evidence |
|---|---|---|
| A1 | No upload size limit | `main.rs:483` adds `web::PayloadConfig::new(upload_limit_bytes)` at the app level, but the audit's specific claim was that `PayloadConfig` doesn't bind to `Multipart` payloads. No explicit byte-counting/limit check was found inside `multipart_audio_parser_service.rs` (tracks or sources variant). Likely still exploitable for the multipart upload path specifically — re-check before closing. |

## Not independently re-checked this pass (treat as still open per the audit)

No evidence of commits touching these since the 2026-11-06 audit, on any
branch:

- **Security:** S5 (concurrent compile binary swap), S6 (IDOR on graphs/regions/region-sets), S7 (sources are global), S8 (token purpose not checked — **fixed 2026-12-22**, see BOM Section 4), S9 (viewer can upload — `can_edit()` commented out), S10 (CSRF/WS origin), S11 (weak secret defaults, secrets in git history).
- **Deploy:** D1/D2 (container boot — config path, `DATABASE_URL` vs `APP__DATABASE__URL`), D7 (migrations not applied on deploy), D8 (Helm values mismatch image repo/tags/env names), D9 (dead integration-test job), D10 (`make up` missing `postgres.yml` dependency), D11 (2 GB root image), D12 (monitoring non-functional).
- **Backend audio pipeline:** A2 (panics on 24-bit/float WAV, disconnect), A3 (stream endpoint isn't a real media endpoint — no Range/206, wrong Content-Type), A4 (decode/encode/wasmtime on async workers, no `spawn_blocking`), A5 (unvalidated sample_rate/channels), A6 (non-atomic multi-step writes, no optimistic locking), A7 (dead server-side cpal player still wired in).
- **Frontend runtime (not yet reached by Phase 2):** F7 (creator play/stop race), F8 (full-track download + unbounded memory), F10 (`_loadGraph` can wedge dry with no try/finally), F11 (WASM compile/instantiate on the render thread), F12 (binaries not versioned by ABI), F13 (transforms don't know sample rate), F14 (no state reset on seek, hard-switch bypass clicks), F15 (`AudioContext.resume()` never called in editor), F16 (volume slider pre-effects), F18 (misc: leaked AudioContexts, dead `AudioCommandDispatcher.ts`, per-block `Vec` allocation in the Rust SDK).
- **Structure/hygiene:** two disagreeing Cargo workspaces, stale duplicate migration folders, ~76 MB of copyrighted samples in git, two frontend lockfiles, near-zero test coverage outside `GraphCompiler.test.ts`.

## How to re-run this check yourself

```bash
# confirm current HEAD's ancestry
git merge-base --is-ancestor <branch> HEAD && echo yes || echo no

# spot-check a specific finding instead of trusting this doc or a commit message
grep -n "<the exact symbol/pattern the audit cited>" <file:line from the audit>
```
