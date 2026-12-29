//! Shared setup for the DB tests: seed users, drafts in known states, and
//! apps that run the real `/draft_transforms` and `/transforms` handlers with
//! a stand-in for JWT auth (the `x-test-user` header becomes the `JwtContext`).

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use actix_web::dev::Service;
use actix_web::http::StatusCode;
use actix_web::{test, web, App, HttpMessage};
use api::controllers::{transform_drafts_controller, transforms_controller};
use api::middlewares::jwt::jwt_context::JwtContext;
use api::transform_drafts::data_provider::transform_drafts_data_provider::{
    CompiledPrimitiveDraft, TransformDraftsDataProvider,
};
use api::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use api::transform_drafts::processor::build_job_config::BuildJobConfig;
use api::transform_drafts::processor::processor::Processor;
use api::transform_drafts::transform_drafts_app_data::TransformDraftsAppData;
use api::transform_drafts::transform_drafts_provider_service::TransformDraftsProviderService;
use api::transforms::data_provider::transforms_data_provider_service::PostgresTransformsDataProvider;
use api::transforms::transforms_app_data::TransformsAppData;
use api::transforms::transforms_provider_service::TransformsProviderService;
use domain::db::db_transform_draft::TransformDraftId;
use domain::domain_user::UserId;
use sqlx::PgPool;
use tokio::sync::Semaphore;

// Requests go through the real `/draft_transforms` handlers and Postgres
// providers. The only stand-in is JWT auth: a test middleware turns the
// `x-test-user` header into the `JwtContext` the real JWT middleware would
// attach.

pub const OWNER: UserId = 1;
pub const OTHER: UserId = 2;

pub async fn insert_users(pool: &PgPool) {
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
pub async fn saved_primitive_draft(pool: &PgPool) -> TransformDraftId {
    saved_primitive_draft_for(pool, OWNER).await
}

pub async fn saved_primitive_draft_for(pool: &PgPool, owner: UserId) -> TransformDraftId {
    saved_primitive_draft_named(pool, owner, "Gain").await
}

pub async fn saved_primitive_draft_named(
    pool: &PgPool,
    owner: UserId,
    name: &str,
) -> TransformDraftId {
    let drafts = PostgresTransformDraftsDataProvider::new(pool.clone());
    let draft = drafts
        .insert_transform_draft(name.into(), None, None, "primitive".into(), owner)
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

pub fn drafts_app_data(pool: &PgPool) -> TransformDraftsAppData {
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

pub async fn call(pool: &PgPool, user: UserId, req: test::TestRequest) -> StatusCode {
    call_with_body(pool, user, req).await.0
}

pub async fn call_with_body(
    pool: &PgPool,
    user: UserId,
    req: test::TestRequest,
) -> (StatusCode, String) {
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(drafts_app_data(pool)))
            .wrap_fn(|req, srv| {
                as_test_user(&req);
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

/// Stand-in for the JWT middleware: the `x-test-user` header becomes the
/// `JwtContext` the real middleware would attach.
pub fn as_test_user(req: &actix_web::dev::ServiceRequest) {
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
}

/// Like `call_with_body`, against the published `/transforms` handlers.
pub async fn call_transforms(
    pool: &PgPool,
    user: UserId,
    req: test::TestRequest,
) -> (StatusCode, String) {
    let app_data = TransformsAppData {
        transforms_service: Arc::new(TransformsProviderService::new(Arc::new(
            PostgresTransformsDataProvider::new(pool.clone()),
        ))),
    };
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(app_data))
            .wrap_fn(|req, srv| {
                as_test_user(&req);
                srv.call(req)
            })
            .service(web::scope("/transforms").configure(transforms_controller::init)),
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

pub fn publish_req(id: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/publish", id.0))
        .set_json(serde_json::json!({ "kind": "primitive" }))
}

pub async fn revoke_everyone_grant(pool: &PgPool, id: TransformDraftId) {
    sqlx::query(
        "DELETE FROM transform_grants WHERE transform_id = $1 AND grantee_kind = 'everyone'",
    )
    .bind(id.0)
    .execute(pool)
    .await
    .unwrap();
}

pub fn graph_using(leaf: TransformDraftId) -> String {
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

pub async fn saved_composite_draft(pool: &PgPool, leaf: TransformDraftId) -> TransformDraftId {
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

pub fn validate_req(composite: TransformDraftId, leaf: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/validate-graph", composite.0))
        .set_json(serde_json::json!({ "graph_json": graph_using(leaf) }))
}

pub fn publish_composite_req(id: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/publish", id.0))
        .set_json(serde_json::json!({ "kind": "composite" }))
}
