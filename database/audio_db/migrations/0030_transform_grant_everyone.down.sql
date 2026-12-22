BEGIN;

DELETE FROM transform_grants WHERE grantee_kind = 'everyone';

DROP INDEX IF EXISTS idx_transform_grants_unique_everyone;

ALTER TABLE transform_grants DROP CONSTRAINT transform_grants_grantee_matches_kind;

ALTER TABLE transform_grants ADD CONSTRAINT transform_grants_exactly_one_grantee
  CHECK (num_nonnulls(grantee_user_id, grantee_workspace_id) = 1);

ALTER TABLE transform_grants DROP COLUMN grantee_kind;

COMMIT;
