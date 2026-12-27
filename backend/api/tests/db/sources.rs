//! Creator sources are the signed-in user's own test inputs (decision 0017):
//! no workspace header is needed, and one user can never list, read, rename
//! or delete another user's source.
//!
//! Real sources handlers and Postgres, mounted the way `main.rs` mounts them
//! (JWT only). JWT auth is stood in by the `x-test-user` header.

use std::sync::Arc;

use actix_web::dev::Service;
use actix_web::http::StatusCode;
use actix_web::{test, web, App, HttpMessage};
use api::controllers::sources_controller;
use api::middlewares::jwt::jwt_context::JwtContext;
use api::sources::data_provider::sources_data_provider_service::PostgresSourcesDataProvider;
use api::sources::multipart_audio_parser::multipart_audio_parser_service::SourceMultipartAudioParserService;
use api::sources::sources_app_data::SourcesAppData;
use api::sources::sources_provider_service::SourcesProviderService;
use api::sources::storage_provider::source_storage_provider_service::SourceStorageProviderService;
use domain::domain_user::UserId;
use sqlx::PgPool;

use super::fixtures::{insert_users, OTHER, OWNER};

async fn source(pool: &PgPool, owner: UserId, name: &str) -> i32 {
    let id: i32 = sqlx::query_scalar(
        "INSERT INTO sources (name, extension, length_seconds, owner_user_id)
         VALUES ($1, 'wav', 1.0, $2) RETURNING source_id",
    )
    .bind(name)
    .bind(owner)
    .fetch_one(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO source_storage (source_id, data) VALUES ($1, $2)")
        .bind(id)
        .bind(vec![1u8, 2, 3])
        .execute(pool)
        .await
        .unwrap();
    id
}

async fn source_name(pool: &PgPool, id: i32) -> Option<String> {
    sqlx::query_scalar("SELECT name FROM sources WHERE source_id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await
        .unwrap()
}

async fn call(pool: &PgPool, user: UserId, req: test::TestRequest) -> (StatusCode, String) {
    let app_data = SourcesAppData {
        sources_service: Arc::new(SourcesProviderService::new(
            Arc::new(PostgresSourcesDataProvider::new(pool.clone())),
            Arc::new(SourceStorageProviderService::new(pool.clone())),
        )),
        multipart_parser: Arc::new(SourceMultipartAudioParserService {
            max_bytes: 1024 * 1024,
        }),
    };
    let app = test::init_service(
        App::new().app_data(web::Data::new(app_data)).service(
            web::scope("/sources")
                .configure(sources_controller::init)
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
                }),
        ),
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

#[ignore]
#[sqlx::test(migrations = "../../database/audio_db/migrations")]
async fn list_returns_only_own_sources_without_a_workspace(pool: PgPool) {
    insert_users(&pool).await;
    source(&pool, OWNER, "mine-a").await;
    source(&pool, OWNER, "mine-b").await;
    source(&pool, OTHER, "theirs").await;

    let (status, body) = call(
        &pool,
        OWNER,
        test::TestRequest::get().uri("/sources/list-sources"),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains("mine-a") && body.contains("mine-b"), "{body}");
    assert!(!body.contains("theirs"), "{body}");
}

#[ignore]
#[sqlx::test(migrations = "../../database/audio_db/migrations")]
async fn cannot_read_another_users_source_audio(pool: PgPool) {
    insert_users(&pool).await;
    let theirs = source(&pool, OTHER, "theirs").await;
    let mine = source(&pool, OWNER, "mine").await;

    let uri = |id: i32| format!("/sources/get-audio?source_id={id}");
    let (status, _) = call(&pool, OWNER, test::TestRequest::get().uri(&uri(theirs))).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = call(&pool, OWNER, test::TestRequest::get().uri(&uri(mine))).await;
    assert_eq!(status, StatusCode::OK);
}

#[ignore]
#[sqlx::test(migrations = "../../database/audio_db/migrations")]
async fn cannot_rename_or_delete_another_users_source(pool: PgPool) {
    insert_users(&pool).await;
    let theirs = source(&pool, OTHER, "theirs").await;

    let rename = test::TestRequest::post()
        .uri("/sources/rename-source")
        .set_json(serde_json::json!({ "source_id": theirs, "source_name": "hijacked" }));
    let (status, _) = call(&pool, OWNER, rename).await;
    assert_ne!(status, StatusCode::OK);

    let delete =
        test::TestRequest::delete().uri(&format!("/sources/delete-source?source_id={theirs}"));
    call(&pool, OWNER, delete).await;

    assert_eq!(source_name(&pool, theirs).await.as_deref(), Some("theirs"));
}

#[ignore]
#[sqlx::test(migrations = "../../database/audio_db/migrations")]
async fn owner_can_rename_and_delete_own_source(pool: PgPool) {
    insert_users(&pool).await;
    let mine = source(&pool, OWNER, "mine").await;

    let rename = test::TestRequest::post()
        .uri("/sources/rename-source")
        .set_json(serde_json::json!({ "source_id": mine, "source_name": "renamed" }));
    let (status, body) = call(&pool, OWNER, rename).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(source_name(&pool, mine).await.as_deref(), Some("renamed"));

    let delete =
        test::TestRequest::delete().uri(&format!("/sources/delete-source?source_id={mine}"));
    let (status, _) = call(&pool, OWNER, delete).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(source_name(&pool, mine).await, None);
}
