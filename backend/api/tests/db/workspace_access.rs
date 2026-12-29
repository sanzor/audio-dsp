//! Editor workspace access: the workspace a request is authorized for must be
//! the workspace in its path, never one named by a header (S3), and a viewer
//! cannot upload tracks (S9).
//!
//! The real route tree (`support::test_app`), so `MembershipMiddleware`
//! wraps the `/{workspace_id}` scope exactly as in production, with real JWT
//! tokens and Postgres.

use actix_web::http::StatusCode;
use actix_web::test;
use domain::domain_user::UserId;
use sqlx::PgPool;

use crate::support::{call, insert_user, insert_users, member, workspace, OTHER, OWNER};

const BYSTANDER: UserId = 3;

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
    insert_user(pool, BYSTANDER, "bystander").await;
    let mine = workspace(pool, OWNER, "mine").await;
    let theirs = workspace(pool, OTHER, "theirs").await;
    member(pool, theirs, BYSTANDER, "editor").await;
    (mine, theirs)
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
