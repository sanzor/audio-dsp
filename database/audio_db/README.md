# audio_db

sqlx migrations live in `migrations/` as `NNNN_name.up.sql` / `NNNN_name.down.sql`. The current schema is described in `DATABASE_SCHEMA.md` at the repo root.

- `just migrate`: apply pending migrations
- `just migrate-info`, `just migrate-down`: inspect, revert the last one
- `just db-seed`: development data

The API can also apply them at startup with `RUN_MIGRATIONS=true`.
