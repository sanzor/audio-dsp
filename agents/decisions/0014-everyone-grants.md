# 0014: Transform access goes through grants; every transform starts with an "everyone" grant

- **Status:** Accepted
- **Date:** 2026-12-22
- **Supersedes:** 0013 section 2 ("Transforms: everything granted to everyone, for now"). The rest of 0013 stands.

## Context

The user (single developer, 2026-12-22) wants the Creator → Editor path to
work for more than one account: one owner per transform who alone edits and
publishes; every draft usable by all users in the Creator; every published
transform usable by all users in the Editor; and room for narrower
permissions later (share with a user or workspace, leases, revocation).

0013 section 2 got the "usable by all" part with no checks at all, and used
`transform.is_default` as an unread "granted to everyone" marker. Three ways
forward were weighed: (1) open up the reads with no checks, (2) a
`visibility` column on `transform`, (3) model "everyone" as a grant row.
The user chose (3): later permissions (per user, per workspace, purchased,
expiring, revoked) are all "who, until when" facts that need rows, so a
`visibility` column would end up as a second access mechanism next to
`transform_grants`.

## Decision

- **One grant table, three grantee kinds.** `transform_grants` (the
  transform ↔ user/workspace many-to-many) gets `grantee_kind`:
  `everyone | user | workspace`. An `everyone` row has no grantee ids; at
  most one per transform.
- **Every transform gets an `everyone` grant when its draft is created**, in
  the same transaction. Existing transforms (drafts, published, seeded
  defaults) are backfilled.
- **One rule, `can_use`:** owner, super admin, or a grant (everyone; the
  caller; a workspace the caller is a member of). Every read path checks it;
  it is defined once (`transform_grants::can_use`) and reused by every query.
- **A grant means "may use", never "may edit".** Save, validate-source,
  publish and delete stay owner-only (`require_owner`).
- **One grant covers both surfaces; each surface picks the artifact.** The
  Creator shows a usable transform's *draft* (read-only unless you own it;
  usable as a composite leaf and in Try It). The Editor only ever sees the
  *published* version. Drafts stay in their own table (`transform_draft`,
  1:1 with `transform`); grants hang off `transform`, which is the identity
  row both share. Split grants per artifact only if a real need appears.
- `is_default` is no longer an access marker; nothing should read it for
  access. It is left in place (removal is a later cleanup).

## Consequences

- Migration `0030_transform_grant_everyone` (grantee kind, constraint,
  backfill).
- Backend read paths: Editor catalog/`/transforms/{id}`/`resolve`/`binaries`
  and Creator draft list/get/resolve/binary/composite leaves all filter or
  403 by `can_use`. The dormant `TransformAccessMiddleware` /
  `TransformAccessContext` stay unused (point checks instead of loading
  every accessible id per request); delete them in a cleanup.
- Creator UI: the transform list shows everyone's drafts; drafts you don't
  own open read-only (no Save / Publish / Delete).
- Not decided here: a UI to add or remove grants, leases and expiry,
  transform versioning (republish still overwrites in place), transitive
  access for composites (using a composite needs access to the composite
  only).
