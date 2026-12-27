-- Sources are a user's own Creator test inputs (decision 0017), not workspace
-- content: the Creator has no workspace. Ownership moves from workspace_id to
-- owner_user_id, backfilled from the workspace's creator. Rows whose workspace
-- was already deleted (workspace_id NULL) were unreachable and are dropped.

BEGIN;

ALTER TABLE sources ADD COLUMN owner_user_id BIGINT REFERENCES users(user_id) ON DELETE CASCADE;

UPDATE sources s
SET owner_user_id = w.created_by
FROM workspaces w
WHERE w.workspace_id = s.workspace_id;

DELETE FROM sources WHERE owner_user_id IS NULL;

ALTER TABLE sources ALTER COLUMN owner_user_id SET NOT NULL;
DROP INDEX IF EXISTS idx_sources_workspace_id;
ALTER TABLE sources DROP COLUMN workspace_id;
CREATE INDEX idx_sources_owner_user_id ON sources(owner_user_id);

COMMIT;
