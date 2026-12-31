# 0021: Transform versions are immutable, and users of a transform pin one

- **Status:** Accepted
- **Date:** 2026-12-31
- **Supersedes:** point 1 of 0002 ("republish overwrites in place").
- **Answers:** the roadmap's open question on composite leaf versions.

## Context

A composite and a region graph reference a transform by bare id, and a
republish overwrites that transform. So a republish can change the sound of
someone else's composite or saved track, or break it when inputs or outputs
change. The problem grows with every layer of nesting.

Other tools were compared:

- **Live link** (Max abstractions, Rockwell Add-On Instructions, Simulink
  library links): every user of the part changes with it.
- **Embedded copy** (Max subpatchers): nothing changes, but the link to the
  original is lost, so there is no update to offer.
- **Pinned version** (TIA Portal types, CODESYS 4 lockfile, Houdini assets):
  existing work keeps its version. In TIA an incompatible change sends the
  direct users back to "in test", while they still reference the last
  released version.

The user (single developer, 2026-12-31) chose pinning, with the rules below.

## Decision

1. **Every publish creates a new immutable version** (v1, v2, ...). No
   publish changes or deletes an earlier version.
2. **Users of a transform pin a version**: composite leaves and Editor
   region graph nodes alike. The pin is set when the part is added, not when
   the composite is published, so what was tested is what ships.
3. **Never-published draft leaves stay live** while authoring. A composite
   can only be published when every leaf is published and pinned.
4. **Upgrades are explicit, even when compatible**, because the same ports
   can still sound different. A newer version only shows as available.
5. **A contract break shows up only when upgrading.** The contract is ports
   and params, compared by name, kind and cardinality. Matching wires stay,
   the others are shown as broken, and the draft cannot be published until
   they are fixed. The published version keeps running and is never stale.
6. **A break concerns direct users only.** A composite that uses the
   upgraded one is affected only if that composite's own contract changes.
7. **Different versions of one transform may run in the same graph.** Each is
   a separate binary, identified by transform id and version.
8. **Wires reference ports by name**, never by position, on both surfaces.
9. **Unpublishing hides a transform from the store but keeps pins working.**
   Only an explicit revocation may make a pinned version unavailable.

At migration, what is published that day becomes v1 and every existing
reference is pinned to it. Earlier, overwritten builds are lost.

## Consequences

- Fixes do not spread by themselves: each layer upgrades and republishes in
  turn. Old binaries are kept, and the runtime must keep running them, which
  constrains the next ABI version (KAN-50).
- Work: KAN-29 (versions and pins), KAN-55 (Editor wires by port name),
  KAN-54 (upgrade flow), then KAN-12. Leases and revocation: KAN-56.
- Not decided here: whether using a composite grants use of its leaves.
- `docs/saas-roadmap.md` updated now. `agents/transforms.md`,
  `agents/invariants.md`, `agents/architecture.md` and
  `features/transform_drafts.md` describe the code as it is, so each changes
  together with the code.
