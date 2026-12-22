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
    saved_primitive_draft_named(pool, owner, "Gain").await
}

async fn saved_primitive_draft_named(pool: &PgPool, owner: UserId, name: &str) -> TransformDraftId {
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

// ── Everyone grants (decision 0014) ─────────────────────────────────────────

async fn revoke_everyone_grant(pool: &PgPool, id: TransformDraftId) {
    sqlx::query(
        "DELETE FROM transform_grants WHERE transform_id = $1 AND grantee_kind = 'everyone'",
    )
    .bind(id.0)
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn new_draft_gets_an_everyone_grant(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    let (kind, granted_by): (String, i64) = sqlx::query_as(
        "SELECT grantee_kind, granted_by FROM transform_grants WHERE transform_id = $1",
    )
    .bind(id.0)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(kind, "everyone");
    assert_eq!(granted_by, OWNER);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn drafts_are_usable_by_everyone_but_editable_only_by_owner(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    let get = || test::TestRequest::get().uri(&format!("/draft_transforms/{}", id.0));
    let binary = || test::TestRequest::get().uri(&format!("/draft_transforms/{}/binary", id.0));
    let resolve = || {
        test::TestRequest::post()
            .uri("/draft_transforms/resolve")
            .set_json(serde_json::json!({ "ids": [id.0] }))
    };
    let delete = || test::TestRequest::delete().uri(&format!("/draft_transforms/{}", id.0));

    for user in [OWNER, OTHER] {
        assert_eq!(call(&pool, user, get()).await, StatusCode::OK);
        assert_eq!(call(&pool, user, binary()).await, StatusCode::OK);
        assert_eq!(call(&pool, user, resolve()).await, StatusCode::OK);
    }
    assert_eq!(
        call(&pool, OTHER, publish_req(id)).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(call(&pool, OTHER, delete()).await, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn without_a_grant_a_draft_is_owner_only(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    revoke_everyone_grant(&pool, id).await;
    let get = || test::TestRequest::get().uri(&format!("/draft_transforms/{}", id.0));
    let binary = || test::TestRequest::get().uri(&format!("/draft_transforms/{}/binary", id.0));

    assert_eq!(call(&pool, OWNER, get()).await, StatusCode::OK);
    assert_eq!(call(&pool, OTHER, get()).await, StatusCode::FORBIDDEN);
    assert_eq!(call(&pool, OTHER, binary()).await, StatusCode::FORBIDDEN);

    // A direct user grant restores use for that user only.
    sqlx::query(
        "INSERT INTO transform_grants (transform_id, grantee_kind, grantee_user_id, granted_by) VALUES ($1, 'user', $2, $3)",
    )
    .bind(id.0)
    .bind(OTHER)
    .bind(OWNER)
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(call(&pool, OTHER, get()).await, StatusCode::OK);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn creator_list_shows_usable_drafts_and_editor_catalog_only_published(pool: PgPool) {
    insert_users(&pool).await;
    let shared_draft = saved_primitive_draft_named(&pool, OWNER, "Shared").await; // never published
    let private_draft = saved_primitive_draft_named(&pool, OWNER, "Private").await;
    revoke_everyone_grant(&pool, private_draft).await;
    let published = saved_primitive_draft_named(&pool, OWNER, "Published").await;
    assert_eq!(
        call(&pool, OWNER, publish_req(published)).await,
        StatusCode::OK
    );

    let transforms = PostgresTransformsDataProvider::new(pool.clone());
    let creator_list: Vec<i64> = transforms
        .get_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.transform_id.0)
        .collect();
    assert!(creator_list.contains(&shared_draft.0));
    assert!(creator_list.contains(&published.0));
    assert!(!creator_list.contains(&private_draft.0));

    let editor_catalog: Vec<i64> = transforms
        .get_published_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.transform_id.0)
        .collect();
    assert!(editor_catalog.contains(&published.0));
    assert!(!editor_catalog.contains(&shared_draft.0));

    // Revoking the published transform's grant removes it from OTHER's catalog.
    revoke_everyone_grant(&pool, published).await;
    let editor_catalog = transforms
        .get_published_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap();
    assert!(!editor_catalog
        .iter()
        .any(|t| t.transform_id.0 == published.0));
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn editor_transform_reads_require_can_use(pool: PgPool) {
    use api::controllers::transforms_controller;
    use api::transforms::transforms_app_data::TransformsAppData;
    use api::transforms::transforms_provider_service::TransformsProviderService;

    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);

    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(TransformsAppData {
                transforms_service: Arc::new(TransformsProviderService::new(Arc::new(
                    PostgresTransformsDataProvider::new(pool.clone()),
                ))),
            }))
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
            .service(web::scope("/transforms").configure(transforms_controller::init)),
    )
    .await;
    let get = |user: UserId| {
        test::TestRequest::get()
            .uri(&format!("/transforms/{}", id.0))
            .insert_header(("x-test-user", user.to_string()))
            .to_request()
    };
    let binaries = |user: UserId| {
        test::TestRequest::post()
            .uri("/transforms/binaries")
            .insert_header(("x-test-user", user.to_string()))
            .set_json(serde_json::json!({ "ids": [id.0] }))
            .to_request()
    };

    assert_eq!(
        test::call_service(&app, get(OTHER)).await.status(),
        StatusCode::OK
    );
    assert_eq!(
        test::call_service(&app, binaries(OTHER)).await.status(),
        StatusCode::OK
    );

    revoke_everyone_grant(&pool, id).await;
    assert_eq!(
        test::call_service(&app, get(OTHER)).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        test::call_service(&app, binaries(OTHER)).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        test::call_service(&app, get(OWNER)).await.status(),
        StatusCode::OK
    );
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

// ── Auth: password login (S1) and token purposes (S8) ───────────────────────
//
// Real `/auth` handlers, `AuthProviderService`, user providers and Postgres.
// A `/protected` scope behind the real `JwtAuthMiddleware` stands in for any
// authenticated API route.

mod auth {
    use std::sync::Arc;

    use actix_web::cookie::Cookie;
    use actix_web::http::StatusCode;
    use actix_web::{test, web, App, HttpResponse};
    use api::auth::auth_app_data::AuthAppData;
    use api::auth::auth_provider_service::AuthProviderService;
    use api::auth::jwt_provider::JwtProvider;
    use api::auth::jwt_provider_service::JwtProviderService;
    use api::auth::mock_email_sender::MockEmailSender;
    use api::controllers::auth_controller;
    use api::memberships::data_provider::memberships_data_provider_service::PostgresMembershipsDataProvider;
    use api::memberships::memberships_provider_service::MembershipsProviderService;
    use api::middlewares::jwt::JwtAuthMiddleware;
    use api::users::data_provider::user_data_provider_service::UserDataProviderService;
    use api::users::user_provider_service::UserProviderService;
    use serde_json::json;
    use sqlx::PgPool;

    const EMAIL: &str = "alice@test";
    const PASSWORD: &str = "correct horse battery staple";

    fn auth_app_data(pool: &PgPool) -> AuthAppData {
        // Token signing reads JWT_SECRET from the environment.
        std::env::set_var("JWT_SECRET", "db-tests-secret");
        let jwt_provider: Arc<dyn JwtProvider> = Arc::new(JwtProviderService);
        AuthAppData {
            auth_provider: Arc::new(AuthProviderService::new(
                Arc::new(UserProviderService::new(Arc::new(
                    UserDataProviderService::new(pool.clone()),
                ))),
                Arc::new(MembershipsProviderService::new(Arc::new(
                    PostgresMembershipsDataProvider::new(pool.clone()),
                ))),
                Arc::clone(&jwt_provider),
                Arc::new(MockEmailSender),
            )),
            jwt_provider,
        }
    }

    async fn protected() -> HttpResponse {
        HttpResponse::Ok().finish()
    }

    macro_rules! app {
        ($pool:expr) => {
            test::init_service(
                App::new()
                    .app_data(web::Data::new(auth_app_data($pool)))
                    .service(web::scope("/auth").configure(auth_controller::init))
                    .service(
                        web::scope("/protected")
                            .wrap(JwtAuthMiddleware)
                            .route("", web::get().to(protected)),
                    ),
            )
            .await
        };
    }

    fn register_req() -> test::TestRequest {
        test::TestRequest::post()
            .uri("/auth/register")
            .set_json(json!({ "email": EMAIL, "password": PASSWORD, "name": "Alice" }))
    }

    fn login_req(email: &str, password: &str) -> test::TestRequest {
        test::TestRequest::post()
            .uri("/auth/login")
            .set_json(json!({ "email": email, "password": password }))
    }

    fn cookie(resp: &actix_web::dev::ServiceResponse, name: &str) -> String {
        resp.response()
            .cookies()
            .find(|c| c.name() == name)
            .map(|c| c.value().to_owned())
            .unwrap_or_else(|| panic!("response has no {name} cookie"))
    }

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn register_stores_a_hash_not_the_password(pool: PgPool) {
        let app = app!(&pool);
        let resp = test::call_service(&app, register_req().to_request()).await;
        assert_eq!(resp.status(), StatusCode::CREATED);

        let stored: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE email = $1")
            .bind(EMAIL)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_ne!(stored, PASSWORD);
        assert!(stored.starts_with("$argon2id$"), "stored: {stored}");
    }

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn login_requires_the_right_password(pool: PgPool) {
        let app = app!(&pool);
        test::call_service(&app, register_req().to_request()).await;

        let ok = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
        assert_eq!(ok.status(), StatusCode::OK);

        let wrong = test::call_service(&app, login_req(EMAIL, "wrong").to_request()).await;
        assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);

        let unknown =
            test::call_service(&app, login_req("nobody@test", PASSWORD).to_request()).await;
        assert_eq!(unknown.status(), StatusCode::UNAUTHORIZED);
    }

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn inactive_user_cannot_log_in(pool: PgPool) {
        let app = app!(&pool);
        test::call_service(&app, register_req().to_request()).await;
        sqlx::query("UPDATE users SET is_active = false WHERE email = $1")
            .bind(EMAIL)
            .execute(&pool)
            .await
            .unwrap();

        let resp = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn legacy_plaintext_password_row_cannot_log_in(pool: PgPool) {
        sqlx::query("INSERT INTO users (email, name, password_hash) VALUES ($1, 'Legacy', 'test')")
            .bind("legacy@test")
            .execute(&pool)
            .await
            .unwrap();
        let app = app!(&pool);

        let resp = test::call_service(&app, login_req("legacy@test", "test").to_request()).await;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn only_access_tokens_authenticate(pool: PgPool) {
        let app = app!(&pool);
        test::call_service(&app, register_req().to_request()).await;
        let login = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
        let access = cookie(&login, "auth_token");
        let refresh = cookie(&login, "refresh_token");
        let verification = JwtProviderService.issue_verification_token(1).unwrap();

        let with_bearer = |token: &str| {
            test::TestRequest::get()
                .uri("/protected")
                .insert_header(("Authorization", format!("Bearer {token}")))
                .to_request()
        };
        assert_eq!(
            test::call_service(&app, with_bearer(&access))
                .await
                .status(),
            StatusCode::OK
        );
        assert_eq!(
            test::call_service(&app, with_bearer(&refresh))
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            test::call_service(&app, with_bearer(&verification))
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
    }

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn refresh_rereads_the_user(pool: PgPool) {
        let app = app!(&pool);
        test::call_service(&app, register_req().to_request()).await;
        let login = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
        let refresh = cookie(&login, "refresh_token");
        let refresh_req = || {
            test::TestRequest::post()
                .uri("/auth/refresh")
                .cookie(Cookie::new("refresh_token", refresh.clone()))
                .to_request()
        };

        let ok = test::call_service(&app, refresh_req()).await;
        assert_eq!(ok.status(), StatusCode::OK);

        sqlx::query("DELETE FROM users WHERE email = $1")
            .bind(EMAIL)
            .execute(&pool)
            .await
            .unwrap();
        let gone = test::call_service(&app, refresh_req()).await;
        assert_eq!(gone.status(), StatusCode::UNAUTHORIZED);
    }

    // ── S2: `/users` is super-admin only ────────────────────────────────────

    #[sqlx::test(migrations = "../../database/audio_db/migrations")]
    #[ignore = "needs DATABASE_URL; run via `just db-tests`"]
    async fn users_api_is_super_admin_only(pool: PgPool) {
        use api::controllers::user_controller;
        use api::middlewares::permissions_context::permissions_context_middleware::PermissionsContextMiddleware;
        use api::users::users_app_data::UsersAppData;

        std::env::set_var("JWT_SECRET", "db-tests-secret");
        let app = test::init_service(
            App::new()
                .app_data(web::Data::new(UsersAppData {
                    user_provider: Arc::new(UserProviderService::new(Arc::new(
                        UserDataProviderService::new(pool.clone()),
                    ))),
                }))
                .service(
                    web::scope("/users")
                        .wrap(PermissionsContextMiddleware::super_admin_users())
                        .wrap(JwtAuthMiddleware)
                        .configure(user_controller::init),
                ),
        )
        .await;

        let list = |token: Option<String>| {
            let req = test::TestRequest::get().uri("/users");
            match token {
                Some(t) => req
                    .insert_header(("Authorization", format!("Bearer {t}")))
                    .to_request(),
                None => req.to_request(),
            }
        };
        let user_token = JwtProviderService
            .issue_user_token(1, Some("u"), Some("u@test"), false)
            .unwrap();
        let admin_token = JwtProviderService
            .issue_user_token(2, Some("a"), Some("a@test"), true)
            .unwrap();

        assert_eq!(
            test::call_service(&app, list(None)).await.status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            test::call_service(&app, list(Some(user_token.clone())))
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            test::call_service(&app, list(Some(admin_token)))
                .await
                .status(),
            StatusCode::OK
        );

        // A normal user can't reset someone else's password either.
        let reset = test::TestRequest::put()
            .uri("/users/2")
            .insert_header(("Authorization", format!("Bearer {user_token}")))
            .set_json(json!({ "password": "pwned" }))
            .to_request();
        assert_eq!(
            test::call_service(&app, reset).await.status(),
            StatusCode::FORBIDDEN
        );
    }
}
