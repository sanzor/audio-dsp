//! Database-backed tests. Each `#[sqlx::test]` gets its own fresh database
//! with every migration in `database/audio_db/migrations` applied, so a
//! broken migration fails here before it fails a deploy.
//!
//! Needs a reachable Postgres in `DATABASE_URL` (a superuser: sqlx creates
//! and drops one database per test). Ignored by plain `cargo test`; run with
//! `just db-tests`.
//!
//! One file per area under `tests/db/`, plus the shared `support` (real
//! route tree, real JWT tokens, seed helpers); this file only declares them.

#[path = "db/auth.rs"]
mod auth;
#[path = "db/composites.rs"]
mod composites;
#[path = "db/copies.rs"]
mod copies;
#[path = "db/grants.rs"]
mod grants;
#[path = "db/graph_save.rs"]
mod graph_save;
#[path = "db/migrations.rs"]
mod migrations;
#[path = "db/publishing.rs"]
mod publishing;
#[path = "db/sources.rs"]
mod sources;
#[path = "db/support.rs"]
mod support;
#[path = "db/version_migration.rs"]
mod version_migration;
#[path = "db/versions.rs"]
mod versions;
#[path = "db/workspace_access.rs"]
mod workspace_access;
