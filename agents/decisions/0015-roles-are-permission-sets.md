# 0015: A role is only a named set of permissions

- **Status:** Accepted
- **Date:** 2026-12-25

## Context

Decision 0013 kept per-workspace roles (`owner`/`editor`/`viewer`) for the
Editor and listed "a small `Permission` enum mapped from roles" as a
follow-up. Handlers still asked the role directly (`role.can_edit()`,
`role.is_owner()`). While fixing S3/S9 the user (single developer,
2026-12-25) questioned why roles exist at all, and settled it: roles, now
and in the future, only ever represent bags of permissions.

## Decision

- Handlers check a **permission**, never a role:
  `role.permissions().contains(&WorkspacePermission::EditContent)`.
- `WorkspaceRole::permissions()` is the only place a role is interpreted.
  Adding a role, or changing what a role grants, is an edit to that table
  and touches no handler.
- Permissions today (`domain::workspace_permission::WorkspacePermission`):
  `View`, `EditContent`, `ManageMembers`, `DeleteWorkspace`.
  Owner (and the non-stored `SuperAdmin`) hold all four; editor holds
  `View` + `EditContent`; viewer holds `View`.
- Being a member of the workspace is checked separately, by
  `MembershipMiddleware`, before any permission check (see S3 in
  `docs/alpha-bill-of-materials.md`).

## Consequences

- The refactor kept every role's access the same except one: deleting a
  region set needed owner, though an editor could already delete the
  track that owns it (which deletes its region sets). It now needs
  `EditContent`, like every other content delete.
- `can_view`/`can_edit`/`is_owner` are gone from `WorkspaceRole`.
- The Creator's model (transform owner + grants, decision 0014) stays
  separate per 0013; a grant is the same idea, a set of permissions on one
  resource, but it shares no types with workspace roles.
- `agents/architecture.md`'s "Access and scope" section updated.
