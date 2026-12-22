-- Decision 0014: transform access goes through grants, and "everyone" is a
-- grant kind. transform_grants stays the transform <-> user/workspace
-- many-to-many; grantee_kind adds a third kind of row with no grantee ids.
BEGIN;

ALTER TABLE transform_grants ADD COLUMN grantee_kind TEXT;

UPDATE transform_grants
SET grantee_kind = CASE WHEN grantee_user_id IS NOT NULL THEN 'user' ELSE 'workspace' END;

ALTER TABLE transform_grants ALTER COLUMN grantee_kind SET NOT NULL;

ALTER TABLE transform_grants DROP CONSTRAINT transform_grants_exactly_one_grantee;

ALTER TABLE transform_grants ADD CONSTRAINT transform_grants_grantee_matches_kind CHECK (
  (grantee_kind = 'everyone'  AND grantee_user_id IS NULL     AND grantee_workspace_id IS NULL) OR
  (grantee_kind = 'user'      AND grantee_user_id IS NOT NULL AND grantee_workspace_id IS NULL) OR
  (grantee_kind = 'workspace' AND grantee_user_id IS NULL     AND grantee_workspace_id IS NOT NULL)
);

CREATE UNIQUE INDEX idx_transform_grants_unique_everyone
  ON transform_grants(transform_id)
  WHERE grantee_kind = 'everyone';

-- Every existing transform (drafts, published, seeded defaults) becomes
-- usable by everyone, granted by its owner -- the behaviour it already had.
INSERT INTO transform_grants (transform_id, grantee_kind, granted_by)
SELECT t.transform_id, 'everyone', t.owner_user_id
FROM transform t
ON CONFLICT DO NOTHING;

COMMIT;
