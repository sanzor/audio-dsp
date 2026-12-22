//! Composite drafts: which leaves validate-graph and publish accept.

use actix_web::http::StatusCode;
use api::transform_drafts::data_provider::transform_drafts_data_provider::{
    CompiledPrimitiveDraft, TransformDraftsDataProvider,
};
use api::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use sqlx::PgPool;

use crate::fixtures::{
    call, call_with_body, insert_users, publish_composite_req, publish_req, revoke_everyone_grant,
    saved_composite_draft, saved_primitive_draft, saved_primitive_draft_for, validate_req, OTHER,
    OWNER,
};

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn validate_graph_accepts_own_saved_draft_leaf(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await; // never published
    let composite = saved_composite_draft(&pool, leaf).await;

    let (status, body) = call_with_body(&pool, OWNER, validate_req(composite, leaf)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn validate_graph_accepts_another_users_shared_draft_leaf(pool: PgPool) {
    insert_users(&pool).await;
    let others_leaf = saved_primitive_draft_for(&pool, OTHER).await;
    let composite = saved_composite_draft(&pool, others_leaf).await;

    let (status, body) = call_with_body(&pool, OWNER, validate_req(composite, others_leaf)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn validate_graph_rejects_a_draft_leaf_without_a_grant(pool: PgPool) {
    insert_users(&pool).await;
    let others_leaf = saved_primitive_draft_for(&pool, OTHER).await;
    revoke_everyone_grant(&pool, others_leaf).await;
    let composite = saved_composite_draft(&pool, others_leaf).await;

    let (status, _) = call_with_body(&pool, OWNER, validate_req(composite, others_leaf)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn published_leaf_resolves_to_published_version_not_newer_draft(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(leaf)).await, StatusCode::OK);

    // Re-save the leaf's draft with its input port renamed. The composite
    // still wires "in", which only the published version has.
    PostgresTransformDraftsDataProvider::new(pool.clone())
        .save_primitive_draft(
            leaf,
            "// edited source".into(),
            CompiledPrimitiveDraft {
                wasm_bytecode: vec![0x00, 0x61, 0x73, 0x6d],
                name: "Gain".into(),
                description: None,
                metadata: r#"{"name":"Gain","description":null,"ports":[{"name":"renamed","direction":"input","order":0,"description":null,"kind":"program","cardinality":"single"},{"name":"out","direction":"output","order":0,"description":null,"kind":"program","cardinality":"many"}],"params":[]}"#.into(),
            },
            None,
            None,
        )
        .await
        .unwrap();
    let composite = saved_composite_draft(&pool, leaf).await;

    let (status, body) = call_with_body(&pool, OWNER, validate_req(composite, leaf)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn publish_composite_requires_published_leaves(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await;
    let composite = saved_composite_draft(&pool, leaf).await;

    let (status, body) = call_with_body(&pool, OWNER, publish_composite_req(composite)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        body,
        format!("leaf transform {} (Gain) is not published yet", leaf.0)
    );

    assert_eq!(call(&pool, OWNER, publish_req(leaf)).await, StatusCode::OK);
    let (status, body) = call_with_body(&pool, OWNER, publish_composite_req(composite)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}
