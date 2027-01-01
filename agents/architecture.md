# Architecture

## Product model

This platform serves two distinct user groups:

- transform creators
- audio artists and editors

Those groups share infrastructure and stored assets, but they do different work and need different UI flows.

## Surface 1: Creator

The creator surface is where a developer or DSP author writes transform code and submits it for compilation.

Core responsibilities:

- author transform source code
- define transform metadata and parameters
- submit compile jobs
- inspect compile status and build output
- publish or version transforms so they can be used in editor graphs
- audition a successfully saved primitive draft locally through the shared worklet
  runtime, using an uploaded source or live microphone input
- record the dry microphone input or the active draft's processed output as a
  Creator signal source for later audition

This is not the DAW graph-editing experience. It is a transform authoring and packaging workflow.

Planned extension:

- a chat interface may help the user generate or edit transform source files directly in the UI
- the AI may scaffold metadata, parameters, and source structure
- generated source still goes through the same save (compile) and publish flow as manually written source

## Surface 2: Editor

The editor surface is where an artist or audio engineer builds audio work by combining existing transforms into a node-based graphical DAG, applied over specific parts of a track (regions) — destructively or non-destructively — with immediate preview as they iterate. See `agents/mission.md` for why this is framed as hands-on experimentation, not just "graph composition."

Core responsibilities:

- load tracks and regions
- drag and drop nodes — sourced from the published catalog, whether authored by this user or by someone else (see `agents/mission.md`'s marketplace framing)
- link transforms into graphs
- fetch and cache published transform binaries for runtime use
- attach graphs to regions or other editing scopes
- preview, iterate, and apply processing — the distinction between a destructive apply (renders/replaces audio) and non-destructive (graph stays live, re-editable) must stay explicit per feature; see the "Decision rule for future changes" below

This is the DAW-facing experience. It should optimize for graph clarity, playback responsiveness, and editing speed.

Access and scope (see `agents/decisions/0013-access-models-and-editor-scope.md`):

- the **workspace** is the sharing boundary: per-workspace roles (`owner`/`editor`/`viewer`, admin → `SuperAdmin`) resolved by `MembershipMiddleware` from the path's `{workspace_id}`; a workspace holds several tracks
- a role is only a named set of permissions (`WorkspaceRole::permissions()`); handlers check `role.permissions().contains(&WorkspacePermission::…)`, never a role (decision 0015)
- the **track** owns its region sets, regions, and graphs: they belong to exactly one track and are never shared by reference; child queries reach the workspace through `tracks`
- reuse is always by **copy-paste at every level** (track, region set, region, graph), never shared references: the editor's job is to save producers clicks and logistics
- this access model is independent of the Creator's (transform owner + grants); the only link is that graphs reference transforms the caller can use (currently all published transforms)

Planned extension:

- a chat interface may help the user build a graph over a selected audio region
- the AI may inspect audio context, region context, and the published transform catalog
- the AI may propose or apply graph edits equivalent to drag-and-drop editor actions
- the AI may save the resulting graph through the normal editor persistence path

## Recommended frontend split

Yes, the frontend should be split conceptually into these two parts:

- `creator` frontend domain
- `editor` frontend domain

Recommended first step:

- keep one repository
- keep one deployable frontend unless release pressure forces separation
- split code by route, feature folder, state ownership, and UI shell

That gives you separation of concerns without paying the cost of two independent frontend apps too early.

The shape, as implemented:

- `frontend/src/app/*` — app shell: entry, routes, pages, layout, account/billing
- `frontend/src/editor/*` — Editor surface: `components/`, `state/` (Zustand stores), `api/` (services + React Query hooks, grouped per resource), `controllers/`, `audio/` (runtime pipeline, `WorkletController`, audio hooks), `selectors/`, `domain/`
- `frontend/src/creator/*` — Creator surface: `components/`, `state/`, `api/`, `controllers/`, `playback/`, `domain/`
- `frontend/src/shared/*` — cross-surface infrastructure only: `ui/` (shadcn primitives), `lib/`, `api/` (http client, query keys), `auth/`, `catalog/` (published-transform store/service/queries, wasm binary cache), `worklet/` (`graph-worklet.js`, message protocol, `GraphCompiler`, node options), `domain/` (types used by both surfaces)

Import boundaries are enforced by ESLint (`frontend/eslint.config.js`, `no-restricted-imports`): `editor` and `creator` may not import each other or `app`; `shared` may import none of `editor`, `creator`, `app`. `shared/catalog` is data access to the one global published catalog, not shared UI or behavior.

Planned AI-oriented subdomains can sit inside those surfaces, for example:

- `frontend/src/creator/chat/*`
- `frontend/src/editor/chat/*`

Use `shared` only for genuinely shared concerns such as auth, design primitives, API client wiring, the published catalog, the worklet runtime/protocol, and common entity types. Do not let graph-editor state or creator compile state leak into the same feature modules.

## Backend shape

The backend has at least two major responsibilities:

1. platform/data APIs
2. transform compilation and processing workflows

### Platform/data APIs

These cover:

- auth
- projects
- workspaces
- tracks
- regions
- graphs
- transform metadata
- persisted artifacts and references

This is primarily represented today by:

- `backend/api`
- `backend/domain`
- `database/`

### Compilation workflow

Compilation runs synchronously inside Save (decision 0010); there is no ticket queue or worker.

The flow is:

1. the creator saves a draft with its source
2. the backend compiles it to WASM and introspects its metadata within that request, under the limits in the `transforms` config section
3. source, binary and metadata are stored together on the draft, or nothing is stored and the compiler errors are returned
4. the creator explicitly publishes before the transform becomes available to the editor surface — a successful save alone does not do this

This compile pipeline should be treated as a product subsystem, not as a side detail of the editor.

WASM compilation is a backend concern. The creator frontend submits source, but it does not compile transforms locally.

That remains true even when source is AI-generated inside the creator UI. AI-assisted authoring changes how source is produced, not how compilation works.

After its owner publishes a transform, anyone holding a grant may discover,
download and use it in both Creator and Editor. A new draft gets an `everyone`
grant, so today that means every signed-in user (decision 0014). Drafts remain
private to their creator; leases and paid entitlements are deferred (KAN-56).
The editor may fetch those published binaries and cache them locally for runtime use, but it does not submit compile jobs or trigger backend compilation.

Creator source compiles against `backend/transform-sdk` — see `agents/transforms.md` for the full ABI, compilation pipeline, and metadata-validation details.

A transform has two independently-writable buckets — save (which compiles) and publish — with an explicit action required to move between them. A successful save never auto-publishes; see `agents/transforms.md` for the full model.

## Editor graph execution planning

The editor should do as much graph-assembly work locally as is practical, provided it does not hurt interaction or playback responsiveness.

That includes frontend-owned tasks such as:

- building the region graph from user edits
- deriving ordered transform lists from a DAG
- validating graph shape before save or preview
- preparing the payload that will be persisted or handed off to runtime layers

This is different from compiling transform code. The editor may assemble and analyze graphs in the frontend, while transform compilation still happens on the backend.

The same rule applies to an agentic editor flow. The AI may inspect the available transform store and synthesize a graph plan for a region, but it must stay within editor responsibilities:

- use published transforms only
- create explicit graph edits
- persist through the same graph save path as manual UI actions

### Ports in editor graphs

Editor transform nodes (`frontend/src/editor/components/canvas/transform-node.tsx`) expose one target handle per input port (`in-<port_id>`, ordered by `port_order`, sidechain styled differently) and one source handle per output port (`out-<port_id>`). The ids are persisted in `graph_state` edges as `fromPortId` / `toPortId` (`flowToGraphRepr`, used by `GraphController.handleSaveGraph`); older edges with no port are attached to the transform's first program input port once its definition is known (`canvas-connections.ts`). A port with `cardinality: single` accepts one incoming edge; duplicates are judged by handle pair.

The region-graph canvas is the working copy (decision 0022 point 4). `useResetFromSavedGraph` reloads it from the saved graph only on a region or graph switch, a deliberate replacement (`GraphStore.markReplaced`, used by Clear Nodes), or a change made elsewhere while the canvas has no unsaved edits; a completed save and its refetch leave it, and its selection, alone. It exposes `hasUnsavedEdits` (canvas content differs from the graph in the store, compared by `canvasSync.contentKey`). Node and edge ids, including the negative ids given on the canvas, are stored as sent.

Undo / redo on that canvas (decision 0022 point 8) keeps snapshots, not reverse operations: `graphHistory.ts` (pure, at most 100 steps) wired by `useGraphHistory`. A step is recorded only for an announced user action (drag, arrow-key move, drop, connect, reconnect, delete, params Apply) that changes `contentKey`; a new user action on the canvas must call `begin` or it can't be undone. The history is cleared when the canvas is loaded from the saved graph on a region or graph switch or a change made elsewhere, not by a completed save. Clear Nodes is the exception: its load is one step on the existing history, and the temp id counter does not move back up. For that, the clear marks the graph replaced in the same tick as it stores the saved graph (`applySavedGraph` with `replacesCanvas`). Undone params reach the running graph as Apply does (`applyRestoredParams`); undone structural edits are not compiled.

The region graph autosaves (decision 0022 points 1, 2, 3, 5). `editor/api/graphs/graphSaver.ts` (no React, no stores; timers and sender injected) is the only writer of graph content and owns its ordering: 1 s after the last change and at most 10 s after the first, never during a drag, one request per graph at a time with the latest content next, nothing sent when the content equals what is saved, retries with growing delay except for client errors. A request is given up after 30 s and retried; the server has no version check, so a given-up write it applies after the retry would win (KAN-45). `save-state` answers 404 for a graph the workspace does not have; the entry is dropped once a refetch lacks the graph too. Save, Clear Nodes (`replace`), copy (`save` first) and delete (`suspend`) go through it. `graphAutosave.ts` wires it (request, stores, logout, `online`, `beforeunload`) and `useGraphAutosave` feeds it the canvas and flushes the graph the canvas leaves. Each request names the workspace the graph was opened in.

Content that is handed over but not confirmed lies in `GraphStore.unsaved`, over whatever the server sends, from the moment it is sent or the graph is left. So `GraphStore.graphs` is the newest content handed over, not proof that it is stored: canvas reload, playback over a region set and transform hydration all read it. An autosave does not refetch the workspace: the response updates the store, and the graph is replaced in place in the cached workspace query, without notifying it (writing the cache normally would reset every store from data older than them). The Save button still refetches. Pending edits live in memory only: logout or an expired session drops them.

A copy of a track, region set or region holds everything below it (KAN-62). The server writes its rows in one transaction (`backend/api/src/subtree_copy.rs`, shared by the three copies); graphs keep their content and start again at version 1. A track's audio is stored after that transaction, and if that fails the copied track is deleted again. The editor does not build the copy from the response: it refetches the workspace (`editor/api/workspace/reloadWorkspace.ts`).

A compile whose definitions or binaries are still downloading waits for them (KAN-64). `useGraphCompiler.compileNow` is the one path for the Compile button, the compile after Save, the automatic compile of a newly shown graph and param changes; `audio/pipeline/compileWaiter.ts` holds the rules. It compiles what is on the canvas when the last download arrives, is replaced by a newer compile, is dropped on a graph switch or once no transforms are left, and fails when a download fails or after 30 s. While it waits, what is playing keeps playing.

`buildRuntimeGraph` keeps the real port ids and turns Source-node edges into `ActiveGraph.rawInputEdges` (raw pipeline audio into the port the edge targets, program or sidechain). `GraphCompiler.compileActiveGraph` resolves port ids against the transform definitions: an unknown port fails the compile, an unwired `program` port fails with "<name>: main input not connected.", and an unwired `sidechain` port stays silent. `GraphInput` nodes without `inputPorts` / `rawInputPortIndexes` (the Creator composite preview) keep the legacy rules (no program-port check; raw audio on port 0 of nodes with no forward incoming edge).

A composite has no WASM. `expandComposites` (run by `runPipeline` between `buildRuntimeGraph` and the compiler) replaces each composite node with the primitive leaves of its `graph_definition`, recursively and wired by port name; leaves run with their default params under node ids at or below -1,000,000,000. Leaves not on an Input-to-Output path are dropped, internal cycles become ordinary feedback edges, and only the composite's Output wiring decides which leaves are audible. A composite that contains itself, or wires an Input straight to an Output, fails the compile. Definitions are resolved down to the leaves and binaries are requested for primitives only (`useTransformDependencies`); an empty binary is a compile error. Leaves follow their latest publish (no version pinning yet).

## Runtime and audio layers

Audio runtime concerns currently span:

- `backend/audiolib`
- `backend/player`
- frontend playback and graph interaction code

The execution model is hybrid and should be treated as the current architecture:

- transform code compilation happens on the backend
- compiled transforms are stored and published by the platform
- the editor may fetch and cache published transform binaries on the frontend
- editor-side DAG construction and graph-derived transform planning happen on the frontend
- once a transform is available to the editor, the runtime chain executes on the frontend through an audio worklet pipeline

What still needs to stay explicit per feature is not whether frontend execution exists, but the exact boundary of responsibility around preview, render, persistence, and playback semantics.

Every feature that touches transforms or playback must state:

- whether it belongs to creator compile flow or editor graph flow
- where DSP executes
- where graph truth lives during editing
- what gets persisted
- whether output is preview-only or a stored rendered artifact

## Current codebase surfaces

Today the repository is organized roughly like this:

- `frontend/`: React application, graph UI, state orchestration, playback-facing UX
- `backend/api`: HTTP/API layer, auth, worker integration, app services. The service graph and the whole route tree, auth/membership middleware included, are built in `api::app` (`AppDeps::build`, `configure`); `main.rs` adds only the `HttpServer`, CORS and request tracing, and the DB tests mount the same `configure`
- `backend/audiolib` and `backend/player`: audio utilities, playback primitives, tests
- `database/`: migrations, stored procedures, seed data, transform assets and metadata support

### Backend configuration

`api::config` (`backend/api/src/config.rs` and `config/`) loads `backend/api/config/<APP_ENV>/settings.json`, then the optional `config/local`, then `APP__*` env vars (`__` separates nesting levels), plus the plain `DATABASE_URL` / `CORS_ALLOWED_ORIGINS` overrides. Each concern gets its own typed section; the `transforms` section (`config/transforms_config.rs`) holds everything about compiling creator source: `build` (sdk path, scratch/target dirs, CARGO_HOME), `limits` (compile timeout, max concurrent compiles, max wasm bytes, metadata fuel) and `compile_user` (uid/gid). Its defaults live once, in its `Default` impls; `config/transforms_config_validation.rs` checks it at load and startup fails with every problem listed. Env names are the section path, e.g. `APP__TRANSFORMS__LIMITS__COMPILE_TIMEOUT_SECS`; the old `TRANSFORM_*` names are rejected at startup with their replacement named. Unknown keys inside `transforms` are an error. Code invariants (compiler-output truncation, the 1 MiB metadata cap, the inherited env allowlist) stay as constants next to the code that relies on them, not config.

The root `justfile` is the single operational entrypoint: project setup and teardown (`just setup`, `just teardown`), local dev (`just dev`, `just e2e`), the Docker stack, migrations/seeds, and the quality gates CI runs (`just --list`).

## Architectural boundaries

### Creator boundary

The creator surface owns:

- code authoring UX
- AI-assisted source generation and editing UX
- compile submission UX
- build status UX
- transform packaging metadata
- client-side "try it" preview execution of a just-compiled (not yet saved/published) binary — a narrow, preview-only runtime dependency on the Editor's worklet machinery (`graph-worklet.js` / `WorkletMessageSender`), reused directly so preview can't diverge from post-publish playback; see `agents/decisions/0003-transform-preview-flow.md` and the worklet dependency noted in `agents/ownership.md`'s Shared zones

It should not own DAW graph editing concerns, and this preview dependency does not extend to reusing the Editor's stateful worklet controller/hooks (`WorkletController`, `useWorkletSetup`) or its global playback state.

### Editor boundary

The editor surface owns:

- graph editing
- AI-assisted graph authoring UX
- region and track processing flows
- playback and waveform interaction
- transform selection and graph composition
- fetching and caching published transform binaries
- frontend execution of published transform chains through the worklet runtime

It should consume published transforms, not define how transforms are authored internally or trigger compilation. The worklet runtime module and message protocol are also relied on by the Creator surface's preview-only flow (read-only reuse, not a fork) — a change to the worklet message protocol or its API must be checked against that dependency too, not just editor playback.

### Shared boundary

Shared platform capabilities include:

- auth and identity
- project/workspace ownership
- storage and persistence
- transform catalog/discovery
- artifact retrieval APIs
- chat/session plumbing for AI-assisted creator and editor experiences

## Decision rule for future changes

When implementing a feature, write down:

- is this for a creator or an editor
- is it manual UX, AI-assisted UX, or shared infrastructure
- does it belong to authoring, compilation, catalog, graph editing, playback, or persistence
- where the DSP executes
- who owns the source of truth at that step
- what tests cover the risk

If a change alters those boundaries, update this file in the same change.
