//! Editor workspace access: the workspace a request is authorized for must be
//! the workspace in its path, never one named by a header (S3), and a viewer
//! cannot upload tracks (S9).
//!
//! Real `MembershipMiddleware`, real workspace handlers and Postgres, mounted
//! the way `main.rs` mounts them. JWT auth is stood in by the `x-test-user`
//! header, as in `fixtures.rs`.

use std::sync::Arc;

use actix_web::dev::Service;
use actix_web::http::StatusCode;
use actix_web::{test, web, App, HttpMessage};
use api::controllers::{tracks_crud_controller, workspace_controller};
use api::memberships::data_provider::memberships_data_provider_service::PostgresMembershipsDataProvider;
use api::memberships::memberships_provider::MembershipsProvider;
use api::memberships::memberships_provider_service::MembershipsProviderService;
use api::middlewares::jwt::jwt_context::JwtContext;
use api::middlewares::membership::MembershipMiddleware;
use api::stored_tracks::data_provider::stored_tracks_data_provider_service::PostgresStoredTracksDataProvider;
use api::tracks::data_provider::tracks_data_provider_service::PostgresTracksDataProvider;
use api::tracks::multipart_audio_parser::multipart_audio_parser_service::MultipartAudioParserService;
use api::tracks::storage_provider::track_storage_provider_service::TrackStorageProviderService;
use api::tracks::tracks_app_data::TracksAppData;
use api::tracks::tracks_provider_service::TracksProviderService;
use api::workspaces::data_provider::workspaces_data_provider_service::PostgresWorkspacesDataProvider;
use api::workspaces::workspaces_app_data::WorkspacesAppData;
use api::workspaces::workspaces_provider_service::WorkspacesProviderService;
use domain::domain_user::UserId;
use sqlx::PgPool;

use super::fixtures::{insert_users, OTHER, OWNER};

const BYSTANDER: UserId = 3;

async fn workspace(pool: &PgPool, owner: UserId, name: &str) -> i32 {
    let id: i32 = sqlx::query_scalar(
        "INSERT INTO workspaces (name, created_by) VALUES ($1, $2) RETURNING workspace_id",
    )
    .bind(name)
    .bind(owner)
    .fetch_one(pool)
    .await
    .unwrap();
    member(pool, id, owner, "owner").await;
    id
}

async fn member(pool: &PgPool, workspace_id: i32, user: UserId, role: &str) {
    sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)")
        .bind(workspace_id)
        .bind(user)
        .bind(role)
        .execute(pool)
        .await
        .unwrap();
}

async fn is_member(pool: &PgPool, workspace_id: i32, user: UserId) -> bool {
    sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS (SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2)",
    )
    .bind(workspace_id)
    .bind(user)
    .fetch_one(pool)
    .await
    .unwrap()
}

/// `OWNER` owns workspace `mine`; `OTHER` owns `theirs`, where `BYSTANDER`
/// is an editor.
async fn setup(pool: &PgPool) -> (i32, i32) {
    insert_users(pool).await;
    sqlx::query("INSERT INTO users (user_id, email, name) VALUES ($1, 'bystander@test', 'b')")
        .bind(BYSTANDER)
        .execute(pool)
        .await
        .unwrap();
    let mine = workspace(pool, OWNER, "mine").await;
    let theirs = workspace(pool, OTHER, "theirs").await;
    member(pool, theirs, BYSTANDER, "editor").await;
    (mine, theirs)
}

async fn call(pool: &PgPool, user: UserId, req: test::TestRequest) -> StatusCode {
    let memberships: Arc<dyn MembershipsProvider> = Arc::new(MembershipsProviderService::new(
        Arc::new(PostgresMembershipsDataProvider::new(pool.clone())),
    ));
    let app_data = WorkspacesAppData {
        workspaces_service: Arc::new(WorkspacesProviderService::new(Arc::new(
            PostgresWorkspacesDataProvider::new(pool.clone()),
        ))),
        memberships_service: Arc::clone(&memberships),
    };
    let tracks_app_data = TracksAppData {
        tracks_service: Arc::new(TracksProviderService::new(
            Arc::new(PostgresTracksDataProvider::new(pool.clone())),
            Arc::new(TrackStorageProviderService::new(Arc::new(
                PostgresStoredTracksDataProvider::new(pool.clone()),
            ))),
        )),
        multipart_parser: Arc::new(MultipartAudioParserService {
            max_bytes: 1024 * 1024,
        }),
    };
    let app = test::init_service(
        // Same nesting as main.rs: membership wraps the `/{workspace_id}` scope.
        App::new()
            .app_data(web::Data::new(app_data))
            .app_data(web::Data::new(tracks_app_data))
            .service(
                web::scope("/v1/workspaces")
                    .service(
                        web::scope("/{workspace_id}")
                            .wrap(MembershipMiddleware { memberships })
                            .configure(workspace_controller::init)
                            .service(web::scope("/tracks").configure(tracks_crud_controller::init)),
                    )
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
    test::call_service(&app, req).await.status()
}

fn remove_req(workspace_id: i32, user: UserId) -> test::TestRequest {
    test::TestRequest::delete().uri(&format!("/v1/workspaces/{workspace_id}/members/{user}"))
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn owner_manages_members_by_path_alone(pool: PgPool) {
    let (_, theirs) = setup(&pool).await;

    let status = call(&pool, OTHER, remove_req(theirs, BYSTANDER)).await;

    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(!is_member(&pool, theirs, BYSTANDER).await);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn header_naming_own_workspace_does_not_authorize_another(pool: PgPool) {
    let (mine, theirs) = setup(&pool).await;

    let req = remove_req(theirs, BYSTANDER).insert_header(("x-project-id", mine.to_string()));
    let status = call(&pool, OWNER, req).await;

    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(is_member(&pool, theirs, BYSTANDER).await);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn non_member_cannot_manage_members(pool: PgPool) {
    let (_, theirs) = setup(&pool).await;

    let status = call(&pool, OWNER, remove_req(theirs, BYSTANDER)).await;

    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(is_member(&pool, theirs, BYSTANDER).await);
}

fn upload_req(workspace_id: i32) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!(
            "/v1/workspaces/{workspace_id}/tracks/add-track-multi"
        ))
        .insert_header(("content-type", "multipart/form-data; boundary=x"))
        .set_payload("--x--\r\n")
}

async fn track_count(pool: &PgPool, workspace_id: i32) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM tracks WHERE workspace_id = $1")
        .bind(workspace_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn viewer_cannot_upload_tracks(pool: PgPool) {
    let (_, theirs) = setup(&pool).await;
    member(&pool, theirs, OWNER, "viewer").await;

    let status = call(&pool, OWNER, upload_req(theirs)).await;

    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(track_count(&pool, theirs).await, 0);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn editor_upload_passes_the_role_check(pool: PgPool) {
    let (_, theirs) = setup(&pool).await;

    // An empty form fails parsing; the point is it gets past the role check.
    let status = call(&pool, BYSTANDER, upload_req(theirs)).await;

    assert_ne!(status, StatusCode::FORBIDDEN);
}
