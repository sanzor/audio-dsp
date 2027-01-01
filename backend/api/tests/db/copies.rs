//! Copying a region, a region set or a track copies everything below it,
//! graphs included, and nothing outside the caller's workspace.

use std::sync::Arc;

use actix_web::http::StatusCode;
use actix_web::test;
use api::tracks::data_provider::tracks_data_provider_service::PostgresTracksDataProvider;
use api::tracks::storage_provider::track_storage_provider::TrackStorageProvider;
use api::tracks::tracks_provider::TracksProvider;
use api::tracks::tracks_provider_service::TracksProviderService;
use domain::db::db_track::TrackId;
use domain::tracks::track_bundle::TrackPayload;
use serde_json::{json, Value};
use sqlx::PgPool;

use crate::support::{call, insert_users, workspace, OTHER, OWNER};

const AUDIO: &[u8] = b"RIFF-audio";

/// A track with audio and two region sets: "verse" holds "intro" (with a
/// graph) and "outro" (without), "chorus" holds "hook" (with a graph).
struct Tree {
    track_id: i32,
    verse_id: i32,
    intro_id: i32,
    intro_graph_id: i32,
}

#[derive(Debug, PartialEq, sqlx::FromRow)]
struct Row {
    region_set: String,
    track_length: f32,
    region: String,
    start_time: f32,
    end_time: f32,
    graph: Option<String>,
    graph_state: Option<Value>,
    version: Option<i32>,
}

#[derive(Debug, PartialEq, sqlx::FromRow)]
struct Totals {
    tracks: i64,
    region_sets: i64,
    regions: i64,
    graphs: i64,
}

fn state(node_id: i32) -> Value {
    json!({
        "schemaVersion": 1,
        "nodes": [{ "id": node_id, "nodeType": "default", "transformId": 7,
                    "position": { "x": 1, "y": 2 }, "params": { "gain": 0.5 } }],
        "edges": []
    })
}

async fn region_set(pool: &PgPool, track_id: i32, name: &str) -> i32 {
    sqlx::query_scalar(
        "INSERT INTO region_sets (track_id, name, track_length_seconds)
         VALUES ($1, $2, 8) RETURNING region_set_id",
    )
    .bind(track_id)
    .bind(name)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn region(pool: &PgPool, set_id: i32, name: &str, start: f32) -> i32 {
    sqlx::query_scalar(
        "INSERT INTO regions (region_set_id, name, start_time_seconds, end_time_seconds)
         VALUES ($1, $2, $3, $3 + 1) RETURNING region_id",
    )
    .bind(set_id)
    .bind(name)
    .bind(start)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn graph(pool: &PgPool, region_id: i32, name: &str, node_id: i32) -> i32 {
    sqlx::query_scalar(
        "INSERT INTO graphs (region_id, name, graph_state, version)
         VALUES ($1, $2, $3, 5) RETURNING graph_id",
    )
    .bind(region_id)
    .bind(name)
    .bind(state(node_id))
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn tree(pool: &PgPool, workspace_id: i32) -> Tree {
    let track_id: i32 = sqlx::query_scalar(
        "INSERT INTO tracks (name, extension, length_seconds, workspace_id)
         VALUES ('song', 'wav', 8, $1) RETURNING track_id",
    )
    .bind(workspace_id)
    .fetch_one(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO track_storage (track_id, data) VALUES ($1, $2)")
        .bind(track_id)
        .bind(AUDIO)
        .execute(pool)
        .await
        .unwrap();

    let verse_id = region_set(pool, track_id, "verse").await;
    let chorus_id = region_set(pool, track_id, "chorus").await;
    let intro_id = region(pool, verse_id, "intro", 0.0).await;
    region(pool, verse_id, "outro", 2.0).await;
    let hook_id = region(pool, chorus_id, "hook", 4.0).await;
    let intro_graph_id = graph(pool, intro_id, "intro graph", -3).await;
    graph(pool, hook_id, "hook graph", -4).await;

    Tree {
        track_id,
        verse_id,
        intro_id,
        intro_graph_id,
    }
}

const ROWS: &str = "SELECT rs.name AS region_set, rs.track_length_seconds AS track_length,
       r.name AS region, r.start_time_seconds AS start_time, r.end_time_seconds AS end_time,
       g.name AS graph, g.graph_state, g.version
  FROM region_sets rs
  JOIN regions r ON r.region_set_id = rs.region_set_id
  LEFT JOIN graphs g ON g.region_id = r.region_id";

async fn rows_of_track(pool: &PgPool, track_id: i32) -> Vec<Row> {
    sqlx::query_as(&format!(
        "{ROWS} WHERE rs.track_id = $1 ORDER BY rs.name, r.start_time_seconds"
    ))
    .bind(track_id)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn rows_of_set(pool: &PgPool, set_id: i32) -> Vec<Row> {
    sqlx::query_as(&format!(
        "{ROWS} WHERE rs.region_set_id = $1 ORDER BY r.start_time_seconds"
    ))
    .bind(set_id)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn totals(pool: &PgPool) -> Totals {
    sqlx::query_as(
        "SELECT (SELECT count(*) FROM tracks) AS tracks,
                (SELECT count(*) FROM region_sets) AS region_sets,
                (SELECT count(*) FROM regions) AS regions,
                (SELECT count(*) FROM graphs) AS graphs",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

/// A copy's rows are the source's, with its graphs back at version 1.
fn as_copied(rows: Vec<Row>) -> Vec<Row> {
    rows.into_iter()
        .map(|row| Row {
            version: row.version.map(|_| 1),
            ..row
        })
        .collect()
}

async fn newest(pool: &PgPool, table: &str, id: &str) -> i32 {
    sqlx::query_scalar(&format!("SELECT max({id}) FROM {table}"))
        .fetch_one(pool)
        .await
        .unwrap()
}

fn copy_region_req(
    workspace_id: i32,
    source: &Tree,
    destination_region_set_id: i32,
) -> test::TestRequest {
    let Tree {
        track_id,
        verse_id,
        intro_id,
        ..
    } = source;
    test::TestRequest::post().uri(&format!(
        "/v1/workspaces/{workspace_id}/regions/copy?sourceRegionId={intro_id}\
         &sourceRegionSetId={verse_id}&sourceTrackId={track_id}\
         &destinationRegionSetId={destination_region_set_id}\
         &destinationTrackId={track_id}&copyName=intro%20copy"
    ))
}

fn copy_region_set_req(workspace_id: i32, region_set_id: i32) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!(
            "/v1/workspaces/{workspace_id}/region-sets/copy-region-set"
        ))
        .set_json(json!({ "regionSetId": region_set_id, "copyName": "verse copy" }))
}

fn copy_track_req(workspace_id: i32, track_id: i32) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/v1/workspaces/{workspace_id}/tracks/copy-track"))
        .set_json(json!({ "track_id": track_id, "copy_track_name": "song copy" }))
}

/// Changing and then deleting the source's graphs must leave the copy alone.
async fn assert_independent(pool: &PgPool, source: &Tree, copy: impl Fn() -> i32) {
    let copied = rows_of_set(pool, copy()).await;
    sqlx::query("UPDATE graphs SET graph_state = $2 WHERE graph_id = $1")
        .bind(source.intro_graph_id)
        .bind(state(-9))
        .execute(pool)
        .await
        .unwrap();
    assert_eq!(rows_of_set(pool, copy()).await, copied);
    sqlx::query("DELETE FROM tracks WHERE track_id = $1")
        .bind(source.track_id)
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn a_region_copy_has_its_graph(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let source = tree(&pool, mine).await;
    let destination = region_set(&pool, source.track_id, "empty").await;

    let status = call(&pool, OWNER, copy_region_req(mine, &source, destination)).await;

    assert_eq!(status, StatusCode::OK);
    let mut expected = as_copied(rows_of_set(&pool, source.verse_id).await);
    expected.truncate(1);
    expected[0].region_set = "empty".into();
    expected[0].region = "intro copy".into();
    assert_eq!(rows_of_set(&pool, destination).await, expected);

    // Saving to the source's graph, then deleting its region, leaves the copy.
    sqlx::query("UPDATE graphs SET graph_state = $2 WHERE graph_id = $1")
        .bind(source.intro_graph_id)
        .bind(state(-9))
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM regions WHERE region_id = $1")
        .bind(source.intro_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(rows_of_set(&pool, destination).await, expected);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn a_region_set_copy_has_its_regions_and_graphs(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let source = tree(&pool, mine).await;

    let status = call(&pool, OWNER, copy_region_set_req(mine, source.verse_id)).await;

    assert_eq!(status, StatusCode::OK);
    let copy_id = newest(&pool, "region_sets", "region_set_id").await;
    let mut expected = as_copied(rows_of_set(&pool, source.verse_id).await);
    for row in &mut expected {
        row.region_set = "verse copy".into();
    }
    assert_eq!(expected.len(), 2);
    assert_eq!(rows_of_set(&pool, copy_id).await, expected);
    assert_independent(&pool, &source, || copy_id).await;
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn a_track_copy_has_its_audio_and_everything_below_it(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let source = tree(&pool, mine).await;

    let status = call(&pool, OWNER, copy_track_req(mine, source.track_id)).await;

    assert_eq!(status, StatusCode::OK);
    let copy_id = newest(&pool, "tracks", "track_id").await;
    assert_ne!(copy_id, source.track_id);
    let expected = as_copied(rows_of_track(&pool, source.track_id).await);
    assert_eq!(expected.len(), 3);
    assert_eq!(rows_of_track(&pool, copy_id).await, expected);
    let audio: Vec<u8> = sqlx::query_scalar("SELECT data FROM track_storage WHERE track_id = $1")
        .bind(copy_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(audio, AUDIO);
    let copied_verse: i32 = sqlx::query_scalar(
        "SELECT region_set_id FROM region_sets WHERE track_id = $1 AND name = 'verse'",
    )
    .bind(copy_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_independent(&pool, &source, || copied_verse).await;
    assert_eq!(rows_of_track(&pool, copy_id).await, expected);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn nothing_is_copied_out_of_or_into_another_workspace(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let theirs = workspace(&pool, OTHER, "theirs").await;
    let own = tree(&pool, mine).await;
    let foreign = tree(&pool, theirs).await;
    let before = totals(&pool).await;

    let refused = [
        // Source outside the path's workspace.
        copy_region_req(mine, &foreign, own.verse_id),
        copy_region_set_req(mine, foreign.verse_id),
        copy_track_req(mine, foreign.track_id),
        // Destination outside it.
        copy_region_req(mine, &own, foreign.verse_id),
        // A workspace the caller is not a member of.
        copy_region_req(theirs, &foreign, foreign.verse_id),
        copy_region_set_req(theirs, foreign.verse_id),
        copy_track_req(theirs, foreign.track_id),
    ];
    for req in refused {
        let status = call(&pool, OWNER, req).await;
        assert_ne!(status, StatusCode::OK);
    }

    assert_eq!(totals(&pool).await, before);
}

struct AudioThatCannotBeStored;

#[async_trait::async_trait]
impl TrackStorageProvider for AudioThatCannotBeStored {
    async fn get_track_payload(&self, _: &TrackId) -> Result<TrackPayload, String> {
        Ok(TrackPayload {
            canonical_audio: AUDIO.to_vec(),
        })
    }

    async fn insert_track_payload(&self, _: &TrackId, _: TrackPayload) -> Result<(), String> {
        Err("storage is full".into())
    }
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore]
async fn a_track_copy_whose_audio_fails_leaves_nothing(pool: PgPool) {
    insert_users(&pool).await;
    let mine = workspace(&pool, OWNER, "mine").await;
    let source = tree(&pool, mine).await;
    let before = totals(&pool).await;
    let tracks = TracksProviderService::new(
        Arc::new(PostgresTracksDataProvider::new(pool.clone())),
        Arc::new(AudioThatCannotBeStored),
    );

    let result = tracks
        .copy_track(&source.track_id, "song copy".into(), mine)
        .await;

    assert_eq!(result.err(), Some("storage is full".into()));
    assert_eq!(totals(&pool).await, before);
}
