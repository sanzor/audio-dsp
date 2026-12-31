//! Migration 0032 against data that predates it, and its down path.

use std::borrow::Cow;

use sqlx::migrate::Migrator;
use sqlx::PgPool;

use crate::support::{insert_users, OWNER};

static ALL: Migrator = sqlx::migrate!("../../database/audio_db/migrations");

const BEFORE_VERSIONS: i64 = 31;

async fn migrate_before_versions(pool: &PgPool) {
    let mut earlier = sqlx::migrate!("../../database/audio_db/migrations");
    earlier.migrations = Cow::Owned(
        ALL.iter()
            .filter(|m| m.version <= BEFORE_VERSIONS)
            .cloned()
            .collect(),
    );
    earlier.run(pool).await.unwrap();
}

async fn insert_transform(
    pool: &PgPool,
    name: &str,
    kind: &str,
    wasm: Option<Vec<u8>>,
    metadata: Option<&str>,
) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO transform (name, description, kind, owner_user_id, source_code, wasm_bytecode, metadata)
         VALUES ($1, 'about', $2, $3, $4, $5, $6) RETURNING transform_id",
    )
    .bind(name)
    .bind(kind)
    .bind(OWNER)
    .bind(wasm.as_ref().map(|_| "// source"))
    .bind(&wasm)
    .bind(metadata)
    .fetch_one(pool)
    .await
    .unwrap()
}

#[derive(Debug, PartialEq, sqlx::FromRow)]
struct Version {
    transform_id: i64,
    version: i32,
    source_code: Option<String>,
    wasm_bytecode: Option<Vec<u8>>,
    metadata: String,
}

async fn all_versions(pool: &PgPool) -> Vec<Version> {
    sqlx::query_as(
        "SELECT transform_id, version, source_code, wasm_bytecode, metadata
         FROM transform_version ORDER BY transform_id, version",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

/// The content columns `transform` had before versions, in id order.
async fn content_on_transform(pool: &PgPool) -> Vec<Content> {
    sqlx::query_as(
        "SELECT transform_id, source_code, wasm_bytecode, metadata, name, description
         FROM transform ORDER BY transform_id",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn has_content_columns(pool: &PgPool) -> i64 {
    sqlx::query_scalar(
        "SELECT count(*) FROM information_schema.columns
         WHERE table_name = 'transform'
           AND column_name IN ('source_code', 'wasm_bytecode', 'metadata')",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn latest_version(pool: &PgPool, id: i64) -> Option<i32> {
    sqlx::query_scalar("SELECT latest_version FROM transform WHERE transform_id = $1")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[derive(Debug, PartialEq, sqlx::FromRow)]
struct Content {
    transform_id: i64,
    source_code: Option<String>,
    wasm_bytecode: Option<Vec<u8>>,
    metadata: Option<String>,
    name: String,
    description: Option<String>,
}

#[sqlx::test(migrations = false)]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn what_was_published_becomes_v1_and_down_then_up_works(pool: PgPool) {
    migrate_before_versions(&pool).await;
    insert_users(&pool).await;
    let primitive =
        insert_transform(&pool, "Old gain", "primitive", Some(vec![0, 1]), Some("{}")).await;
    let composite = insert_transform(&pool, "Old chain", "composite", None, Some("{}")).await;
    let draft = insert_transform(&pool, "Never published", "primitive", None, None).await;
    let before = content_on_transform(&pool).await;

    ALL.run(&pool).await.unwrap();

    let expected = |transform_id, source: Option<&str>, wasm| Version {
        transform_id,
        version: 1,
        source_code: source.map(Into::into),
        wasm_bytecode: wasm,
        metadata: "{}".into(),
    };
    let backfilled = vec![
        expected(primitive, Some("// source"), Some(vec![0, 1])),
        expected(composite, None, None),
    ];
    assert_eq!(all_versions(&pool).await, backfilled);
    assert_eq!(latest_version(&pool, primitive).await, Some(1));
    assert_eq!(latest_version(&pool, composite).await, Some(1));
    assert_eq!(latest_version(&pool, draft).await, None);
    assert_eq!(has_content_columns(&pool).await, 0);

    ALL.undo(&pool, BEFORE_VERSIONS).await.unwrap();
    let gone: bool = sqlx::query_scalar("SELECT to_regclass('transform_version') IS NULL")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(gone);
    assert_eq!(content_on_transform(&pool).await, before);

    ALL.run(&pool).await.unwrap();
    assert_eq!(all_versions(&pool).await, backfilled);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn down_keeps_only_the_latest_version(pool: PgPool) {
    insert_users(&pool).await;
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO transform (name, kind, owner_user_id) VALUES ('Gain', 'primitive', $1)
         RETURNING transform_id",
    )
    .bind(OWNER)
    .fetch_one(&pool)
    .await
    .unwrap();
    for version in [1, 2] {
        sqlx::query(
            "INSERT INTO transform_version (transform_id, version, source_code, wasm_bytecode, metadata)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(id)
        .bind(version)
        .bind(format!("// v{version}"))
        .bind(vec![version as u8])
        .bind(format!("{{\"v\":{version}}}"))
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query("UPDATE transform SET latest_version = 2 WHERE transform_id = $1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();

    ALL.undo(&pool, BEFORE_VERSIONS).await.unwrap();

    let restored = content_on_transform(&pool).await;
    assert_eq!(restored[0].source_code.as_deref(), Some("// v2"));
    assert_eq!(restored[0].wasm_bytecode, Some(vec![2]));
    assert_eq!(restored[0].metadata.as_deref(), Some(r#"{"v":2}"#));
}
