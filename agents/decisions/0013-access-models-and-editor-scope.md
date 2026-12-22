# 0013: Separate access models per surface; workspace shares, track owns; copy-paste at every level

- **Status:** Accepted; section 2 superseded by 0014
- **Date:** 2026-12-18

## Context

A review of resource access (2026-12-18) found three overlapping, partly
dead transform-access models in the backend:

- published reads (`transform_authz::require_access`,
  `get_published_transforms_for_workspace_and_user`) are global: any
  authenticated user, existence check only;
- `list_accessible_transform_ids` + `TransformAccessMiddleware` +
  `transform_draft_authz::require_access` (owner / `is_default` / grants)
  exist but are wired to no route;
- `transform_grants` has a live CRUD controller but no read path consults it;
- both publish UPDATEs set `transform.is_default = true`, contradicting
  migration 0028's comment that creator-published transforms are private.

The Editor already has workspace-scoped role-based access:
`MembershipMiddleware` resolves `owner | editor | viewer` (admin →
`SuperAdmin`) from `/v1/workspaces/{workspace_id}/...`; handlers check
`role.can_edit()/can_view()`; only `tracks` (and `sources`) carry
`workspace_id`, and region-set/region/graph queries join up to `tracks` to
enforce it (the IDOR fix). The open question was whether the Editor's scope
should be the workspace or the track, and whether Creator and Editor should
share one access model.

The Editor's core product purpose shapes the answer: it exists to take
logistics off music producers — copy-paste at every level (track, region
set, region, graph) instead of rebuilding by hand with many clicks.

## Decision

### 1. Two access models, one per surface — not unified

| | Creator | Editor |
|---|---|---|
| Protected unit | a single transform | a workspace (container of work) |
| Model | owner + grants | per-workspace roles (`owner`/`editor`/`viewer`) |
| Rights | owner: edit/publish/grant; grantee: use only, never edit | view / edit everything in the workspace |
| Future | grants become leases (invite/purchase, expiry, revocation) | optional per-track sharing as an exception |

The only coupling: an Editor graph references transforms by id, and those
transforms must be usable by the caller. Identity (users) is the only other
shared concept.

### 2. Transforms: everything granted to everyone, for now

No transform access checks are added now. All published transforms are
usable by every authenticated user, and that stays the deliberate alpha
behaviour.

`transform.is_default = true` (set on every publish) is the "granted to
everyone" marker. Nothing reads it yet; it must not be removed as a bug.
When leases arrive, the migration is mechanical: one "everyone" grant per
`is_default` row (a single grant row with an `everyone` grantee kind — never
a row per user), then read paths switch to a single `can_use` check:
owner, admin, or an active grant (everyone / user / workspace member).

Deferred, not decided: non-admin publishing, the lease schema, transform
versioning (a precondition for selling leases, since republish overwrites in
place), discoverability vs. usability, and transitive access for composites.

### 3. Editor scope: the workspace shares, the track owns

- **Workspace = sharing boundary** — who may see/edit. Think "project/song
  holding several tracks" (e.g. stems worked on side by side in the sidebar).
  Not one workspace per track: that would force per-track invitations and
  break multi-track work.
- **Track = ownership boundary (aggregate root)** — region sets, regions,
  and graphs belong to exactly one track, cascade with it, and are never
  shared by reference across tracks.
- Authorization stays at the workspace (`MembershipMiddleware`); integrity
  stays at the track (child rows reach the workspace through `tracks`). No
  `workspace_id` columns are added to child tables.
- Per-track sharing, if ever needed, is added later as an exception (a grant
  on a track), not by changing the base model.

### 4. Copy-paste at every level is the primary reuse mechanism

- Reuse across the hierarchy is always an explicit **copy**, never a shared
  reference: a pasted track / region set / region / graph is independent of
  its source and can be changed without affecting it. This is what lets a
  region set be "applied" to another track — you paste a copy and adjust it.
- Copy is offered at every level: track, region set, region, graph,
  consistent with the existing clipboard approach (the clipboard holds the
  source id; paste triggers a backend copy).
- Permissions: copying within a workspace requires edit there; copying across
  workspaces (not yet supported) requires view on the source and edit on the
  destination.
- Pasted graphs keep their transform references by id; with everything
  granted to everyone that's always valid. Under future leases, a node whose
  transform the user can't use renders as "unavailable" rather than breaking
  playback.

## Consequences

- `agents/transforms.md` "Alpha catalog policy" — documents `is_default` as
  the "granted to everyone" marker and points here.
- `agents/architecture.md` "Surface 2: Editor" — adds the access/scope and
  copy-paste model.
- Follow-up work (not done by this decision; to be scoped via
  `product-owner` → `editor-agent` / `creator-agent`):
  - Editor authz tidy-up without changing semantics: one typed
    `WorkspaceScope { workspace_id: WorkspaceId, role }` extractor instead of
    separate `RoleContext` + `WorkspaceContext` and raw `i32`; permission
    checks by route (GET → view, mutations → edit, explicit owner-only
    exceptions) instead of `if !role.can_edit()` in each handler; a small
    `Permission` enum mapped from roles. Must keep SQL-level workspace scoping
    and add cross-workspace regression tests.
  - Optional: nest routes under `/workspaces/{ws}/tracks/{track_id}/...` so
    the track aggregate is explicit and checked once.
  - Copy gaps to close: `CopyRegionSetRequest` has no destination track
    (region set → another track isn't possible yet); copies are
    single-workspace only.
  - Dead transform-access code (`TransformAccessMiddleware`,
    `transform_draft_authz::require_access`, `list_accessible_transform_ids`)
    stays until the lease work, which either wires it to `can_use` or deletes
    it.
  - Fix migration 0028's comment drift via a code comment next to the publish
    queries in `transform_drafts_data_provider_service.rs` (migrations are not
    edited).
