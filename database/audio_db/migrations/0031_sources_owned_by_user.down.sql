-- Back to workspace-scoped sources: each source goes to the owner's oldest
-- workspace; sources of users with no workspace are left with NULL (unreachable).

BEGIN;

ALTER TABLE sources ADD COLUMN workspace_id INTEGER REFERENCES workspaces(workspace_id) ON DELETE SET NULL;

UPDATE sources s
SET workspace_id = (
  SELECT w.workspace_id FROM workspaces w
  WHERE w.created_by = s.owner_user_id
  ORDER BY w.created_at, w.workspace_id
  LIMIT 1
);

DROP INDEX IF EXISTS idx_sources_owner_user_id;
ALTER TABLE sources DROP COLUMN owner_user_id;
CREATE INDEX idx_sources_workspace_id ON sources(workspace_id);

COMMIT;
