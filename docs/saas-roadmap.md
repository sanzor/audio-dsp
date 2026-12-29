# SaaS roadmap — from alpha to paying users

Living plan (started 2026-12-25). Updated as work lands; items move from
`[ ]` to `[x]` with the date and commit. The alpha detail lives in
`docs/alpha-bill-of-materials.md`; this file is the order of work above it.

Scope rule (decision 0016): the Creator's unit of work is the **draft**
(one author), the Editor's is the **track** (region sets × regions ×
graphs) inside a **workspace** that several users share. Sources are
Creator test inputs owned by the user (decision 0017).

## Open work at a glance (2026-12-30)

Mirrored in Jira project KAN. This file stays the source of truth for
decisions and detail; the sections below hold the history and context.
Order is the suggested order of work.

**MVP — finish both flows (epic KAN-4)**
1. KAN-10 Editor: destructive apply — render the selected region set over
   the track, overwrite stored audio (0018, 0019).
2. KAN-11 Editor: verify saving the whole arrangement non-destructively.
3. KAN-13 Creator C6: validation on save (duplicate ids, dangling leaves);
   cycles allowed (0020).
4. KAN-12 Creator C4: persist composite node params.
5. KAN-14 Editor E5: copy-paste gaps + no-overlap rule for regions (0019).
6. KAN-15 Creator: record yourself into a source (later).

**Housekeeping and tech debt (epic KAN-5)**
- KAN-16 CI: get the E2E workflow green on Actions (non-blocking for now).
- KAN-17 Rust toolchain 1.90 → current (unblocks newer wasmtime/sqlx/tokio).
- KAN-18 DB tests for the Editor's workspace-scoped queries.
- KAN-19 Editor authz tidy-up: typed WorkspaceScope, route-level checks.
- KAN-20 Optional: nest Editor routes under tracks.
- KAN-21 Editor: "unavailable" node state for revoked transforms.

**Group 2 — before a stranger can sign up (epic KAN-6)**
- KAN-22 One deployed environment (host, managed Postgres, TLS, backups).
- KAN-23 S10/S11: CSRF, websocket origin, no weak secret defaults.
- KAN-24 Password reset (needs KAN-25).
- KAN-25 Generic SMTP EmailSender (lettre).

**Group 3 — money (epic KAN-7)**
- KAN-26 Admin path: users.is_admin into the token.
- KAN-27 Mount the Stripe webhook.
- KAN-28 Enforce tier limits.
- KAN-29 Transform versioning, then leases; decide composite leaf pinning.

**Group 4 — scale and cost (epic KAN-8)**
- KAN-30 Track audio into object storage.
- KAN-31 A3–A7: streaming/range, compile worker, atomic writes.
- KAN-32 Error tracking and alerts.

**Group 5 — product (epic KAN-9)**
- KAN-33 Workspace sharing UI.
- KAN-34 Copy region set across tracks and workspaces.
- KAN-35 Landing page.

**Open decisions:** composite leaf versions — follow latest (today) vs
pinned at publish (intent; needs KAN-29).

## MVP — the two core flows (current focus, 2026-12-25)

Nothing below matters until one person can do both flows end to end.

**Creator** — a playground (decision 0017): drag your drafts and published
transforms onto the canvas, wire a graph, pick a source, run it; save a
graph that verifies as a composite transform.
- [x] Canvas with MY DRAFTS + STORE palette, wiring, validate-graph,
      Try it, publish gate; covered by `e2e/scenarios/creator-publish-to-editor.spec.ts`.
- [x] Try it inputs: test tone, uploaded source, live microphone.
- [x] Sources owned by the user, not a workspace (C5, migration 0031,
      2026-12-27).
- [x] Playground = a draft: the create modal picks primitive or composite,
      then Create (already works; decision 0018). No scratch canvas.
- [ ] Verify-on-save covers what "like a compile" needs: inputs/outputs
      present and port types match (check what validate-graph already
      enforces).
- [x] Walk it by hand and list what is still rough or missing (walk-throughs
      2026-12-25 and 2026-12-27; findings below).
- [ ] Later: record yourself into a source.

**Editor** — the producer's flow:
- [x] Upload audio → a track in the workspace (many per workspace).
      Browser-checked 2026-12-27 (B2).
      Exists: `tracks/add-track-multi`. Model already split: `tracks` is
      the container + metadata (region sets hang off it), `track_storage`
      holds its audio 1:1 (inline bytes now; `uri` ready for object
      storage). No rename needed.
- [x] Region sets, regions, graphs on it. Browser-checked 2026-12-27 (B3);
      copy-paste gaps remain (E5).
- [x] Play it to test, over the audio: a selected region, or the selected
      region set over the whole track (E4, decision 0019, 2026-12-28).
      Published composites are expanded into their leaves (E3).
- [ ] Save the whole thing non-destructively (graph `save-state` exists;
      the whole arrangement's save is unverified).
- [ ] Apply destructively, whenever the user chooses: render the graphs
      over the track's audio and write the result to `track_storage`.
      Missing. Overwrites the stored audio, no undo (decision 0018).

### Walk-through findings (qa-agent, 2026-12-25)

Neither flow works end to end yet. Evidence (screenshots, worklet logs):
`/tmp/claude-1000/s/293103819131/scratchpad/walk/` (scratch, not kept).

Editor:
- [x] E1 (fixed 2026-12-27, browser-checked) Save and Compile always crash: the click event reaches
      `handleSave`/`compileNow` as the nodes override (`canvas-panel.tsx`
      → `canvas-toolbar.tsx`). Nothing built in the UI can be saved.
- [x] E2 (fixed 2026-12-27, browser-checked) Unsaved canvas wiped on the first drop of a not-yet-loaded
      transform and on opening node details (reset effect depends on
      `summaries`); Apply then saves the wiped graph.
- [x] E3 (fixed 2026-12-29; E2E browser check covers a simple chain composite) Published composites don't run and mute output: no composite
      expansion, `/transforms/binaries` gives empty bytes for them.
- [x] E4 (fixed 2026-12-28, browser-checked) Only the selected region's graph plays; playing the track or a
      region set plays dry. No per-region scheduling over the track.
      Decision 0019: play the selected region set; regions in a set never overlap.
- [ ] E5 Copy-paste gaps: no track paste; region / region-set copies drop
      graphs; pasting a region into its own set overlaps exactly; a second
      graph on a region is a raw 500 (`graphs_region_id_key`).
- [x] (fixed 2026-12-29, not yet browser-checked) E6 Small: region slider max 100 s on a 10 s track; region set modal
      titled "Create New Track".

Creator:
- [x] C1 (fixed 2026-12-27, browser-checked) Primitive Try it sends no params (`buildPrimitivePlaybackGraph([])`)
      so a transform with params traps (`unreachable`); a late error
      subscription hides it behind ENGINE: PLAYING. The E2E only checks
      that label.
- [x] C2 (fixed 2026-12-27, browser-checked) No Play button with INPUT = Tone, the default (`playback-stripe.tsx`).
- [x] C3 (fixed 2026-12-27, browser-checked) Composite Try it ignores Input/Output wiring; any leaf with no
      downstream leaf is also sent to output.
- [ ] C4 Composite node params aren't saved (graph schema has no params;
      composite publish writes empty params).
- [x] C5 (fixed 2026-12-27) Sources need a workspace (400 without one) — decision 0017.
      Migration 0031: `sources.owner_user_id` replaces `workspace_id`
      (backfilled from the workspace creator); `/sources` is JWT-only.
- [ ] C6 Validation passes cycles, self-loops, dangling leaves, duplicate
      node ids. Decide: are cycles intended feedback (the compiler has
      feedback buffers)? Save also accepts invalid graphs; only publish
      rejects them.
      2026-12-29: cycles are allowed (decision 0020). Remaining: duplicate
      node ids, dangling leaves, and save running the same checks as publish.
- [x] C7 (fixed 2026-12-29, not yet browser-checked) Small: MY DRAFTS palette entries squash when the list is long;
      time readout lags.

Re-walk 2026-12-27: E1, E2, C1–C3 pass; A1–A3, B2–B3 pass; B4 passes
for a primitive chain on the selected region. E3–E6, C4–C7 still reproduce.
New, minor:
- [x] C8 (fixed 2026-12-29, not yet browser-checked) Param sliders are disabled while stopped (primitive panel and
      composite Details), so values can't be set before the first Play.
- [x] (fixed 2026-12-29, not yet browser-checked) E7 Editor: Play is dry until "Effects On"; Activate alone reads
      "Effects: bypassed, Playable: no". Apply in node details also saves
      the graph. After the region ends, Stop is disabled; Compile gives
      no feedback.
- [x] (fixed 2026-12-29, not yet browser-checked) E8 Editor: React warns about mixing `border` and `borderColor`
      (likely `canvas-toolbar.tsx`).

## Group 1 — finish the alpha

- [x] B2: wasmtime 30 → 36.0.25 LTS (2026-12-25). Newer majors need a
      toolchain bump past the pinned Rust 1.90; revisit with that.
- [x] B2: sqlx 0.7 → 0.8.6 (2026-12-25); 0.9 also needs a newer toolchain.
- [x] B2: `just audit` in CI, five reasoned ignores in the `justfile`
      (2026-12-25); HTTP/2 off in actix-web (removed vulnerable `h2`).
- [x] F2: worklet output safety (2026-12-25): NaN/Inf scrubbed per node,
      final output hard-clamped to ±1.0. Not yet checked by ear.
- [ ] Follow-up, not blocking: Rust toolchain bump (1.90 → current) to
      take wasmtime 52 / sqlx 0.9.
- [x] ~~Creator Try It with real sources~~ — dropped 2026-12-25 (0016),
      back in the MVP as user-owned sources (0017).

## Group 2 — before a stranger can sign up

- [ ] One deployed environment: host, managed Postgres, TLS, backups.
- [ ] S10/S11: CSRF / websocket origin, no weak secret defaults.
- [ ] Password reset (needs the SMTP sender below to deliver the link).
- [ ] SMTP sender, when the first outside user needs email: one generic
      `lettre` implementation of the `EmailSender` trait, configured by
      `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`/`EMAIL_FROM`; unset keeps
      `MockEmailSender`. No paid provider: works with free tiers (Brevo,
      Resend), a Gmail app password, or Mailpit locally. Not blocking:
      login never checks `is_verified`, so until then users are invited by
      hand and marked verified in the database.

## Group 3 — money

- [ ] Admin path: login copies `users.is_admin` into the token (it always
      issues `false` today); set the flag by hand in SQL. Needed once
      products/tiers are edited through the API or an admin screen exists;
      until then, do admin work in SQL.
- [ ] Mount the Stripe webhook (code exists in `stripe/`, not routed).
- [ ] Enforce tier limits (`tier_configs` is stored, never read).
- [ ] Transform versioning, then leases (purchased/expiring grants).
      Composite leaf versions (2026-12-29, undecided): today a composite
      follows each leaf's latest publish, so republishing a leaf can break
      the composite's contract. The user's intent is frozen leaves, pinned
      at the composite's publish; needs versioning first.

## Group 4 — scale and cost

- [ ] Track audio out of Postgres (`track_storage` bytea) into object
      storage with signed URLs.
- [ ] A3–A7: streaming/range, compile worker offload, atomic writes.
- [ ] Error tracking and alerts.

## Group 5 — product

- [ ] Workspace sharing UI: invite, members, roles (backend exists).
- [ ] Copy-paste gaps (0013): region set → another track; across workspaces.
- [ ] Landing page.

## Log

- 2026-12-25: plan written; Section 1 security (S1/S2/S3/S9) already done.
- 2026-12-25: group 1 done (B2, F2). Next: group 2.
- 2026-12-25: email is no longer a group 2 blocker (no paid provider;
  generic SMTP behind the existing trait, when needed).
- 2026-12-25: MVP flows put first; admin path moved to group 3.
- 2026-12-25: Creator = playground, sources back as user-owned test inputs (0017).
- 2026-12-25: playground is a draft picked at creation; apply overwrites (0018).
- 2026-12-25: browser walk-through: neither flow works end to end; E1–E6, C1–C7 logged.
- 2026-12-27: E1, E2, C1–C3 fixed and browser-checked; C8, E7, E8 logged.
- 2026-12-27: C5 sources are user-owned (migration 0031).
- 2026-12-28: E4 track/set playback (decision 0019); region-switch graph bug fixed.
- 2026-12-30: remaining items filed in Jira (KAN-4..KAN-35); E2E CI made non-blocking.
