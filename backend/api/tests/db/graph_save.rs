//! `PUT /graphs/save-state`: a graph that isn't in the path's workspace is
//! 404, so that a client stops retrying it.

use actix_web::http::StatusCode;
use actix_web::test;
use serde_json::json;
use sqlx::PgPool;

use crate::support::{call, insert_users, workspace, OTHER, OWNER};

const STATE: &str = r#"{"schemaVersion":1,"nodes":[],"edges":[]}"#;

/// A track with one region set, region and graph in `workspace_id`.
async fn graph(pool: &PgPool, workspace_id: i32) -> i32 {
    sqlx::query_scalar(
        "WITH t AS (
             INSERT INTO tracks (name, extension, length_seconds, workspace_id)
             VALUES ('t', 'wav', 1, $1) RETURNING track_id
         ), rs AS (
             INSERT INTO region_sets (track_id, name, track_length_seconds)
             SELECT track_id, 's', 1 FROM t RETURNING region_set_id
         ), r AS (
             INSERT INTO regions (region_set_id, name, start_time_seconds, end_time_seconds)
             SELECT region_set_id, 'r', 0, 1 FROM rs RETURNING region_id
         )
         INSERT INTO graphs (region_id, name) SELECT region_id, 'g' FROM r RETURNING graph_id",
    )
    .bind(workspace_id)
    .fetch_one(pool)
    .await
    .unwrap()
}

fn save_req(workspace_id: i32, graph_id: i32) -> test::TestRequest {
    test::TestRequest::put()
        .uri(&format!("/v1/workspaces/{workspace_id}/graphs/save-state"))
        .set_json(json!({ "graphId": graph_id, "state": STATE }))
}

async fn version(pool: &PgPool, graph_id: i32) -> i32 {
    sqlx::query_scalar("SELECT version FROM graphs WHERE graph_id = $1")
        .bind(graph_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn saves_a_graph_of_the_workspace(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let graph_id = graph(&pool, mine).await;
    let before = version(&pool, graph_id).await;

    let status = call(&pool, OWNER, save_req(mine, graph_id)).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(version(&pool, graph_id).await, before + 1);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn a_graph_that_does_not_exist_is_not_found(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let graph_id = graph(&pool, mine).await;

    let status = call(&pool, OWNER, save_req(mine, graph_id + 1)).await;

    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn a_graph_of_another_workspace_is_not_found_and_untouched(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let theirs = workspace(&pool, OTHER, "theirs").await;
    let graph_id = graph(&pool, theirs).await;
    let before = version(&pool, graph_id).await;

    let status = call(&pool, OWNER, save_req(mine, graph_id)).await;

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(version(&pool, graph_id).await, before);
}
