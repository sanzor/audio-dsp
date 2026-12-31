-- Puts the latest version's content back on `transform` and drops the version
-- table. Every older version is lost and can't be recovered.
BEGIN;

ALTER TABLE transform
  ADD COLUMN source_code TEXT,
  ADD COLUMN wasm_bytecode BYTEA,
  ADD COLUMN metadata TEXT;

UPDATE transform t
SET source_code = v.source_code,
    wasm_bytecode = v.wasm_bytecode,
    metadata = v.metadata
FROM transform_version v
WHERE v.transform_id = t.transform_id AND v.version = t.latest_version;

-- Dropping the column drops the foreign key to transform_version with it.
ALTER TABLE transform DROP COLUMN latest_version;
DROP TABLE transform_version;

COMMIT;
