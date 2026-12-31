//! Immutable transform versions (decision 0021): every publish adds one,
//! versioned reads keep the access rules, and published rows stay undeletable.

use actix_web::http::StatusCode;
use actix_web::test::TestRequest;
use api::transform_drafts::data_provider::transform_drafts_data_provider::{
    CompiledPrimitiveDraft, TransformDraftsDataProvider,
};
use api::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use domain::db::db_transform_draft::TransformDraftId;
use serde_json::{json, Value};
use sqlx::PgPool;
use tokio::task::JoinSet;

use crate::support::{
    call, call_with_body, insert_users, publish_composite_req, publish_req, revoke_everyone_grant,
    saved_composite_draft, saved_primitive_draft, saved_primitive_draft_named, OTHER, OWNER,
};

const V1_WASM: &str = "AGFzbQ=="; // [0, 'a', 's', 'm'], what the seed helper saves
const V2_WASM: &str = "AGFzbQI="; // the same plus one byte

/// Every column of one version row, as text, to compare byte for byte.
async fn version_row(pool: &PgPool, id: TransformDraftId, version: i32) -> String {
    sqlx::query_scalar(
        "SELECT v::text FROM transform_version v WHERE transform_id = $1 AND version = $2",
    )
    .bind(id.0)
    .bind(version)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn versions(pool: &PgPool, id: TransformDraftId) -> Vec<i32> {
    sqlx::query_scalar(
        "SELECT version FROM transform_version WHERE transform_id = $1 ORDER BY version",
    )
    .bind(id.0)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn save_v2(pool: &PgPool, id: TransformDraftId) {
    PostgresTransformDraftsDataProvider::new(pool.clone())
        .save_primitive_draft(
            id,
            "// source v2".into(),
            CompiledPrimitiveDraft {
                wasm_bytecode: vec![0x00, 0x61, 0x73, 0x6d, 0x02],
                name: "Gain".into(),
                description: None,
                metadata: r#"{"name":"Gain","description":null,"ports":[{"name":"out","direction":"output","order":0,"description":null,"kind":"program","cardinality":"many"}],"params":[]}"#.into(),
            },
            Some("Gain two".into()),
            Some("second".into()),
        )
        .await
        .unwrap();
}

/// A primitive published twice: v1 as seeded, v2 from `save_v2`.
async fn published_twice(pool: &PgPool) -> TransformDraftId {
    let id = saved_primitive_draft(pool).await;
    assert_eq!(call(pool, OWNER, publish_req(id)).await, StatusCode::OK);
    save_v2(pool, id).await;
    assert_eq!(call(pool, OWNER, publish_req(id)).await, StatusCode::OK);
    id
}

fn get(id: TransformDraftId, version: Option<i32>) -> TestRequest {
    let query = version.map_or_else(String::new, |v| format!("?version={v}"));
    TestRequest::get().uri(&format!("/transforms/{}{query}", id.0))
}

fn post(path: &str, body: Value) -> TestRequest {
    TestRequest::post()
        .uri(&format!("/transforms/{path}"))
        .set_json(body)
}

async fn json_of(pool: &PgPool, req: TestRequest) -> Value {
    let (status, body) = call_with_body(pool, OTHER, req).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    serde_json::from_str(&body).unwrap()
}

#[derive(Debug, PartialEq)]
struct Binary {
    version: i64,
    wasm_base64: String,
}

fn binary(version: i64, wasm_base64: &str) -> Binary {
    Binary {
        version,
        wasm_base64: wasm_base64.into(),
    }
}

/// The returned binaries, ordered by version.
fn binaries_of(response: &Value) -> Vec<Binary> {
    let mut found: Vec<Binary> = response["binaries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| {
            binary(
                b["version"].as_i64().unwrap(),
                b["wasm_base64"].as_str().unwrap(),
            )
        })
        .collect();
    found.sort_by_key(|b| b.version);
    found
}

/// A resolve/binaries body; a selector without a version means the latest.
fn selection(selectors: &[Value]) -> Value {
    json!({ "transforms": selectors })
}

fn latest_of(id: TransformDraftId) -> Value {
    json!({ "id": id.0 })
}

fn at_version(id: TransformDraftId, version: i32) -> Value {
    json!({ "id": id.0, "version": version })
}

fn versions_of(response: &Value) -> Vec<i64> {
    let mut found: Vec<i64> = response["transforms"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["version"].as_i64().unwrap())
        .collect();
    found.sort();
    found
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn republish_adds_v2_and_leaves_v1_untouched(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);
    let v1 = version_row(&pool, id, 1).await;

    save_v2(&pool, id).await;
    let (status, body) = call_with_body(&pool, OWNER, publish_req(id)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["version"], 2);

    assert_eq!(versions(&pool, id).await, vec![1, 2]);
    assert_eq!(version_row(&pool, id, 1).await, v1);

    for req in [get(id, None), get(id, Some(2))] {
        let latest = json_of(&pool, req).await;
        assert_eq!(latest["version"], 2);
        assert_eq!(latest["name"], "Gain two");
        assert_eq!(latest["description"], "second");
        assert_eq!(latest["source_code"], "// source v2");
    }
    let old = json_of(&pool, get(id, Some(1))).await;
    assert_eq!(old["version"], 1);
    // Name and description belong to the transform, not to a version.
    assert_eq!(old["name"], "Gain two");
    assert_eq!(old["description"], "second");
    assert_eq!(old["source_code"], "// source");
    assert!(old["metadata_json"].as_str().unwrap().contains(r#""in""#));

    let body = selection(&[latest_of(id)]);
    let latest = json_of(&pool, post("binaries", body.clone())).await;
    assert_eq!(binaries_of(&latest), vec![binary(2, V2_WASM)]);
    let latest = json_of(&pool, post("resolve", body)).await;
    assert_eq!(versions_of(&latest), vec![2]);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn a_failed_publish_leaves_no_version(pool: PgPool) {
    insert_users(&pool).await;
    saved_primitive_draft_named(&pool, OWNER, "Taken").await;
    let id = saved_primitive_draft(&pool).await;
    let drafts = PostgresTransformDraftsDataProvider::new(pool.clone());

    // The version is inserted before the rename that hits the unique name.
    let published = drafts
        .publish_compiled_transform(
            id,
            vec![1],
            "// source".into(),
            "Taken".into(),
            None,
            "{}".into(),
        )
        .await;

    assert!(published.is_err());
    assert!(versions(&pool, id).await.is_empty());
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn a_never_published_draft_can_still_be_deleted(pool: PgPool) {
    insert_users(&pool).await;
    let first = saved_primitive_draft_named(&pool, OWNER, "One").await;
    let second = saved_primitive_draft_named(&pool, OWNER, "Two").await;
    for uri in [
        format!("/transforms/{}", first.0),
        format!("/draft_transforms/{}", second.0),
    ] {
        let delete = TestRequest::delete().uri(&uri);
        assert_eq!(call(&pool, OWNER, delete).await, StatusCode::NO_CONTENT);
    }
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn publishing_unchanged_content_still_makes_a_version(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);
    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);

    assert_eq!(versions(&pool, id).await, vec![1, 2]);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn one_request_returns_two_versions_of_a_transform(pool: PgPool) {
    insert_users(&pool).await;
    let id = published_twice(&pool).await;
    let both = selection(&[at_version(id, 1), at_version(id, 2)]);
    // The latest plus an older version; v2 named twice over is listed once.
    let mixed = selection(&[latest_of(id), at_version(id, 1), at_version(id, 2)]);

    for body in [both, mixed] {
        let resolved = json_of(&pool, post("resolve", body.clone())).await;
        assert_eq!(versions_of(&resolved), vec![1, 2]);
        let binaries = json_of(&pool, post("binaries", body)).await;
        assert_eq!(
            binaries_of(&binaries),
            vec![binary(1, V1_WASM), binary(2, V2_WASM)]
        );
    }
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn unknown_or_unpublished_versions_are_not_found(pool: PgPool) {
    insert_users(&pool).await;
    let published = saved_primitive_draft(&pool).await;
    assert_eq!(
        call(&pool, OWNER, publish_req(published)).await,
        StatusCode::OK
    );
    let draft = saved_primitive_draft_named(&pool, OWNER, "Draft only").await;

    for req in [
        get(published, Some(2)),
        get(published, Some(0)),
        get(draft, None),
        get(draft, Some(1)),
    ] {
        assert_eq!(call(&pool, OWNER, req).await, StatusCode::NOT_FOUND);
    }
    // One missing item fails the whole request.
    for body in [
        selection(&[at_version(published, 1), at_version(published, 2)]),
        selection(&[latest_of(published), at_version(published, 2)]),
        selection(&[latest_of(published), latest_of(draft)]),
    ] {
        for path in ["resolve", "binaries"] {
            assert_eq!(
                call(&pool, OWNER, post(path, body.clone())).await,
                StatusCode::NOT_FOUND
            );
        }
    }
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn versioned_reads_need_access(pool: PgPool) {
    insert_users(&pool).await;
    let hidden = published_twice(&pool).await;
    revoke_everyone_grant(&pool, hidden).await;
    let open = saved_primitive_draft_named(&pool, OWNER, "Open").await;
    assert_eq!(call(&pool, OWNER, publish_req(open)).await, StatusCode::OK);

    assert_eq!(
        call(&pool, OTHER, get(hidden, Some(1))).await,
        StatusCode::FORBIDDEN
    );
    // An allowed item doesn't carry a forbidden one through, with or without
    // a version.
    for body in [
        selection(&[latest_of(open), at_version(hidden, 1)]),
        selection(&[at_version(open, 1), latest_of(hidden)]),
    ] {
        for path in ["resolve", "binaries"] {
            assert_eq!(
                call(&pool, OTHER, post(path, body.clone())).await,
                StatusCode::FORBIDDEN
            );
        }
    }
    assert_eq!(
        call(&pool, OWNER, get(hidden, Some(1))).await,
        StatusCode::OK
    );
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn composite_publish_is_versioned_and_cannot_be_deleted(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(leaf)).await, StatusCode::OK);
    let composite = saved_composite_draft(&pool, leaf).await;
    for _ in 0..2 {
        let (status, body) = call_with_body(&pool, OWNER, publish_composite_req(composite)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    assert_eq!(versions(&pool, composite).await, vec![1, 2]);
    let first = json_of(&pool, get(composite, Some(1))).await;
    assert_eq!(first["kind"], "composite");
    assert!(first["metadata_json"].as_str().unwrap().contains("graph"));
    let binaries = json_of(
        &pool,
        post("binaries", selection(&[at_version(composite, 1)])),
    )
    .await;
    assert!(binaries_of(&binaries).is_empty());

    for path in ["transforms", "draft_transforms"] {
        for id in [composite, leaf] {
            let delete = TestRequest::delete().uri(&format!("/{path}/{}", id.0));
            assert_eq!(call(&pool, OWNER, delete).await, StatusCode::CONFLICT);
        }
    }
    assert_eq!(versions(&pool, composite).await, vec![1, 2]);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn the_old_ids_body_is_rejected(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);

    for path in ["resolve", "binaries"] {
        for body in [json!({ "ids": [id.0] }), json!({})] {
            assert_eq!(
                call(&pool, OWNER, post(path, body)).await,
                StatusCode::BAD_REQUEST
            );
        }
    }
}

#[derive(Debug, PartialEq, sqlx::FromRow)]
struct Stored {
    version: i32,
    source_code: String,
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn concurrent_publishes_take_consecutive_versions(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    let mut publishes = JoinSet::new();
    for n in 0..8 {
        let drafts = PostgresTransformDraftsDataProvider::new(pool.clone());
        publishes.spawn(async move {
            let published = drafts
                .publish_compiled_transform(
                    id,
                    vec![n],
                    format!("// {n}"),
                    "Gain".into(),
                    None,
                    "{}".into(),
                )
                .await
                .unwrap();
            Stored {
                version: published.version.unwrap(),
                source_code: format!("// {n}"),
            }
        });
    }
    let mut taken = Vec::new();
    while let Some(result) = publishes.join_next().await {
        taken.push(result.unwrap());
    }
    taken.sort_by_key(|s| s.version);

    let stored: Vec<Stored> = sqlx::query_as(
        "SELECT version, source_code FROM transform_version WHERE transform_id = $1 ORDER BY version",
    )
    .bind(id.0)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(stored, taken);
    assert_eq!(
        stored.iter().map(|s| s.version).collect::<Vec<_>>(),
        (1..=8).collect::<Vec<_>>()
    );
}
