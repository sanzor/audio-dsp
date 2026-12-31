-- Decision 0021: every publish creates a new immutable version.
--
-- `transform` holds what is common to a transform (owner, kind, icon, name,
-- description) and which version is the latest. `transform_version` holds the
-- content, one complete row per publish. Rows there are inserted, never
-- updated; they only go away with their transform, which can't be deleted
-- once published.
--
-- Backfill: whatever is published today (metadata IS NOT NULL) becomes v1.
-- Builds overwritten by earlier republishes are gone and can't be recovered.
BEGIN;

CREATE TABLE transform_version (
  transform_id BIGINT NOT NULL REFERENCES transform(transform_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  source_code TEXT,
  -- NULL for a composite, which has no binary of its own.
  wasm_bytecode BYTEA,
  metadata TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (transform_id, version)
);

-- NULL until the first publish.
ALTER TABLE transform ADD COLUMN latest_version INTEGER;

INSERT INTO transform_version (transform_id, version, source_code, wasm_bytecode, metadata)
SELECT transform_id, 1, source_code, wasm_bytecode, metadata
FROM transform
WHERE metadata IS NOT NULL;

UPDATE transform SET latest_version = 1 WHERE metadata IS NOT NULL;

-- The latest version always exists. A NULL latest_version is not checked.
ALTER TABLE transform
  ADD CONSTRAINT transform_latest_version_fkey
  FOREIGN KEY (transform_id, latest_version)
  REFERENCES transform_version (transform_id, version);

ALTER TABLE transform
  DROP COLUMN source_code,
  DROP COLUMN wasm_bytecode,
  DROP COLUMN metadata;

COMMIT;
