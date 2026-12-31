-- ==========================================================================
-- CLEAN E2E DATA (DEV)
-- ==========================================================================
-- Deletes only rows that Playwright runs and manual walkthroughs create in a
-- local database: tracks and transforms whose name starts with `e2e-`,
-- `walk-` or `walkN-` (e.g. `walk2-`). Seed data and anything else are kept.
--
-- * Tracks: their region sets, regions, graphs and stored audio go with them
--   (ON DELETE CASCADE).
-- * Transforms: drafts, versions, binaries, ports, params, grants and
--   composite graphs go with them (ON DELETE CASCADE). A matching transform is kept if a graph
--   or a transform that is NOT being deleted still uses it, so nothing left
--   behind points at a missing transform.
--
-- Safe to run more than once. Run with `just db-clean-e2e`.

BEGIN;

CREATE TEMP TABLE e2e_tracks ON COMMIT DROP AS
SELECT track_id FROM tracks WHERE name ~ '^(e2e|walk[0-9]*)-';

DELETE FROM tracks WHERE track_id IN (SELECT track_id FROM e2e_tracks);

CREATE TEMP TABLE e2e_transforms ON COMMIT DROP AS
SELECT transform_id FROM transform WHERE name ~ '^(e2e|walk[0-9]*)-';

-- Keep a matching transform that something outside the cleanup still uses:
-- a remaining editor graph node (`"transformId": N`), or a remaining
-- composite's draft, stored versions or graph (`"transform_id": N`). Old
-- versions stay runnable, so their leaves do too.
DELETE FROM e2e_transforms e
WHERE EXISTS (
    SELECT 1 FROM graphs g
    WHERE g.graph_state::text ~ ('"transformId": *' || e.transform_id || '\M')
)
OR EXISTS (
    SELECT 1 FROM transform t
    LEFT JOIN transform_draft d ON d.transform_id = t.transform_id
    LEFT JOIN transform_composite c ON c.transform_id = t.transform_id
    WHERE t.transform_id NOT IN (SELECT transform_id FROM e2e_transforms)
      AND (
        coalesce(d.metadata, '') ~ ('"transform_id": *' || e.transform_id || '\M')
        OR coalesce(c.graph_definition::text, '') ~ ('"transform_id": *' || e.transform_id || '\M')
      )
)
OR EXISTS (
    SELECT 1 FROM transform_version v
    WHERE v.transform_id NOT IN (SELECT transform_id FROM e2e_transforms)
      AND v.metadata ~ ('"transform_id": *' || e.transform_id || '\M')
);

DELETE FROM transform WHERE transform_id IN (SELECT transform_id FROM e2e_transforms);

COMMIT;
