//! Every migration applies cleanly to an empty database.

use sqlx::PgPool;

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn migrations_apply_to_an_empty_database(pool: PgPool) {
    let pending: i64 =
        sqlx::query_scalar("SELECT count(*) FROM _sqlx_migrations WHERE NOT success")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(pending, 0);

    // Spot-check the tables the creator/editor access model relies on.
    for table in [
        "transform",
        "transform_draft",
        "tracks",
        "workspace_members",
    ] {
        let exists: bool = sqlx::query_scalar("SELECT to_regclass($1) IS NOT NULL")
            .bind(table)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert!(exists, "table {table} missing after migrations");
    }
}
