//! Database-backed tests. Each `#[sqlx::test]` gets its own fresh database
//! with every migration in `database/audio_db/migrations` applied, so a
//! broken migration fails here before it fails a deploy.
//!
//! Needs a reachable Postgres in `DATABASE_URL` (a superuser: sqlx creates
//! and drops one database per test). Ignored by plain `cargo test`; run with
//! `just db-tests`.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use actix_web::dev::Service;
use actix_web::http::StatusCode;
use actix_web::{test, web, App, HttpMessage};
use api::controllers::transform_drafts_controller;
use api::middlewares::jwt::jwt_context::JwtContext;
use api::transform_drafts::data_provider::transform_drafts_data_provider::{
    CompiledPrimitiveDraft, TransformDraftsDataProvider,
};
use api::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use api::transform_drafts::processor::build_job_config::BuildJobConfig;
use api::transform_drafts::processor::processor::Processor;
use api::transform_drafts::transform_drafts_app_data::TransformDraftsAppData;
use api::transform_drafts::transform_drafts_provider_service::TransformDraftsProviderService;
use api::transforms::data_provider::transforms_data_provider::TransformsDataProvider;
use api::transforms::data_provider::transforms_data_provider_service::PostgresTransformsDataProvider;
use domain::db::db_transform_draft::TransformDraftId;
use domain::domain_user::UserId;
use sqlx::PgPool;
use tokio::sync::Semaphore;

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

// ── Creator publishing (decision 0013) ──────────────────────────────────────
//
// These go through the real `/draft_transforms` handlers and Postgres
// providers. The only stand-in is JWT auth: a test middleware turns the
// `x-test-user` header into the `JwtContext` the real JWT middleware would
// attach.

const OWNER: UserId = 1;
const OTHER: UserId = 2;

async fn insert_users(pool: &PgPool) {
    sqlx::query(
        "INSERT INTO users (user_id, email, name) VALUES ($1, 'owner@test', 'owner'), ($2, 'other@test', 'other')",
    )
    .bind(OWNER)
    .bind(OTHER)
    .execute(pool)
    .await
    .unwrap();
}

/// A primitive draft owned by `OWNER`, saved with a (fake) successful build,
/// so it's publishable. Compilation itself is covered by
/// `transform_compile_pipeline`; publish never recompiles.
async fn saved_primitive_draft(pool: &PgPool) -> TransformDraftId {
    saved_primitive_draft_for(pool, OWNER).await
}

async fn saved_primitive_draft_for(pool: &PgPool, owner: UserId) -> TransformDraftId {
    let drafts = PostgresTransformDraftsDataProvider::new(pool.clone());
    let draft = drafts
        .insert_transform_draft("Gain".into(), None, None, "primitive".into(), owner)
        .await
        .unwrap();
    drafts
        .save_primitive_draft(
            draft.transform_id,
            "// source".into(),
            CompiledPrimitiveDraft {
                wasm_bytecode: vec![0x00, 0x61, 0x73, 0x6d],
                name: "Gain".into(),
                description: None,
                metadata: r#"{"name":"Gain","description":null,"ports":[{"name":"in","direction":"input","order":0,"description":null,"kind":"program","cardinality":"single"},{"name":"out","direction":"output","order":0,"description":null,"kind":"program","cardinality":"many"}],"params":[]}"#.into(),
            },
            None,
            None,
        )
        .await
        .unwrap();
    draft.transform_id
}

fn drafts_app_data(pool: &PgPool) -> TransformDraftsAppData {
    let processor = Processor::new(
        BuildJobConfig {
            sdk_path: PathBuf::from("unused"),
            build_workdir: std::env::temp_dir(),
            cargo_target_dir: std::env::temp_dir(),
            cargo_home: std::env::temp_dir(),
            compile_timeout: Duration::from_secs(1),
            max_wasm_bytes: 1,
            compile_user: None,
            compile_semaphore: Arc::new(Semaphore::new(1)),
        },
        1,
    );
    TransformDraftsAppData {
        transform_drafts_service: Arc::new(TransformDraftsProviderService::new(
            Arc::new(PostgresTransformDraftsDataProvider::new(pool.clone())),
            processor,
        )),
    }
}

async fn call(pool: &PgPool, user: UserId, req: test::TestRequest) -> StatusCode {
    call_with_body(pool, user, req).await.0
}

async fn call_with_body(
    pool: &PgPool,
    user: UserId,
    req: test::TestRequest,
) -> (StatusCode, String) {
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(drafts_app_data(pool)))
            .wrap_fn(|req, srv| {
                let user_id = req
                    .headers()
                    .get("x-test-user")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<UserId>().ok());
                if let Some(user_id) = user_id {
                    req.extensions_mut().insert(JwtContext {
                        user_id,
                        is_admin: false,
                    });
                }
                srv.call(req)
            })
            .service(web::scope("/draft_transforms").configure(transform_drafts_controller::init)),
    )
    .await;
    let req = req
        .insert_header(("x-test-user", user.to_string()))
        .to_request();
    let resp = test::call_service(&app, req).await;
    let status = resp.status();
    let body = test::read_body(resp).await;
    (status, String::from_utf8_lossy(&body).into_owned())
}

fn publish_req(id: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/publish", id.0))
        .set_json(serde_json::json!({ "kind": "primitive" }))
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn owner_can_publish_and_it_reaches_the_shared_catalog(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);

    // The editor catalog lists it for any user, not just the owner.
    let catalog = PostgresTransformsDataProvider::new(pool.clone())
        .get_published_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap();
    assert!(catalog.iter().any(|t| t.transform_id.0 == id.0));

    let granted_to_everyone: bool =
        sqlx::query_scalar("SELECT is_default FROM transform WHERE transform_id = $1")
            .bind(id.0)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(granted_to_everyone);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn non_owner_cannot_publish(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    assert_eq!(
        call(&pool, OTHER, publish_req(id)).await,
        StatusCode::FORBIDDEN
    );
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn drafts_are_owner_only(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    let get = || test::TestRequest::get().uri(&format!("/draft_transforms/{}", id.0));
    let binary = || test::TestRequest::get().uri(&format!("/draft_transforms/{}/binary", id.0));

    assert_eq!(call(&pool, OWNER, get()).await, StatusCode::OK);
    assert_eq!(call(&pool, OTHER, get()).await, StatusCode::FORBIDDEN);
    assert_eq!(call(&pool, OWNER, binary()).await, StatusCode::OK);
    assert_eq!(call(&pool, OTHER, binary()).await, StatusCode::FORBIDDEN);
}

// ── Composite drafts using unpublished leaves ───────────────────────────────

fn graph_using(leaf: TransformDraftId) -> String {
    serde_json::json!({
        "nodes": [
            { "node_kind": "primitive", "node_id": 1, "transform_id": leaf.0 },
            { "node_kind": "input", "node_id": 2, "name": "in" },
            { "node_kind": "output", "node_id": 3, "name": "out" }
        ],
        "edges": [
            { "from_node_id": 2, "from_port": "signal", "to_node_id": 1, "to_port": "in" },
            { "from_node_id": 1, "from_port": "out", "to_node_id": 3, "to_port": "signal" }
        ]
    })
    .to_string()
}

async fn saved_composite_draft(pool: &PgPool, leaf: TransformDraftId) -> TransformDraftId {
    let drafts = PostgresTransformDraftsDataProvider::new(pool.clone());
    let draft = drafts
        .insert_transform_draft("Chain".into(), None, None, "composite".into(), OWNER)
        .await
        .unwrap();
    drafts
        .save_composite_draft(draft.transform_id, graph_using(leaf), None, None)
        .await
        .unwrap();
    draft.transform_id
}

fn validate_req(composite: TransformDraftId, leaf: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/validate-graph", composite.0))
        .set_json(serde_json::json!({ "graph_json": graph_using(leaf) }))
}

fn publish_composite_req(id: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/publish", id.0))
        .set_json(serde_json::json!({ "kind": "composite" }))
}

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
async fn validate_graph_rejects_another_users_draft_leaf(pool: PgPool) {
    insert_users(&pool).await;
    let others_leaf = saved_primitive_draft_for(&pool, OTHER).await;
    let composite = saved_composite_draft(&pool, others_leaf).await;

    let (status, _) = call_with_body(&pool, OWNER, validate_req(composite, others_leaf)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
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
