//! Composite drafts: which leaves validate-graph and publish accept.

use actix_web::http::StatusCode;
use api::transform_drafts::data_provider::transform_drafts_data_provider::{
    CompiledPrimitiveDraft, TransformDraftsDataProvider,
};
use api::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use sqlx::PgPool;

use crate::support::{
    call, call_with_body, graph_using, insert_users, publish_composite_req, publish_req,
    revoke_everyone_grant, save_composite_req, saved_composite_draft, saved_primitive_draft,
    saved_primitive_draft_for, saved_primitive_draft_named, validate_graph_req, validate_req,
    OTHER, OWNER,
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

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn binaries_omit_composites(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await;
    let composite = saved_composite_draft(&pool, leaf).await;
    assert_eq!(call(&pool, OWNER, publish_req(leaf)).await, StatusCode::OK);
    assert_eq!(
        call(&pool, OWNER, publish_composite_req(composite)).await,
        StatusCode::OK
    );

    let req = actix_web::test::TestRequest::post()
        .uri("/transforms/binaries")
        .set_json(serde_json::json!({ "transforms": [{ "id": leaf.0 }, { "id": composite.0 }] }));
    let (status, body) = call_with_body(&pool, OWNER, req).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let body: serde_json::Value = serde_json::from_str(&body).unwrap();

    // A composite has no wasm of its own (the Editor expands its graph), so it
    // is left out instead of being sent as an empty binary.
    let ids: Vec<i64> = body["binaries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["transform_id"].as_i64().unwrap())
        .collect();
    assert_eq!(ids, vec![leaf.0]);
    assert!(!body["binaries"][0]["wasm_base64"]
        .as_str()
        .unwrap()
        .is_empty());
}

// Saving (and so autosave, decision 0022) accepts a graph that isn't finished
// or isn't valid; validate-graph and publish are where it is rejected.
#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn save_accepts_a_graph_that_validate_and_publish_reject(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(leaf)).await, StatusCode::OK);
    let composite = saved_composite_draft(&pool, leaf).await;

    // A second copy of the leaf, fed by the Input and wired to no Output.
    let mut graph: serde_json::Value = serde_json::from_str(&graph_using(leaf)).unwrap();
    graph["nodes"].as_array_mut().unwrap().push(
        serde_json::json!({ "node_kind": "primitive", "node_id": 4, "transform_id": leaf.0 }),
    );
    graph["edges"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!(
            { "from_node_id": 2, "from_port": "signal", "to_node_id": 4, "to_port": "in" }
        ));
    let graph = graph.to_string();

    let (status, body) = call_with_body(&pool, OWNER, save_composite_req(composite, &graph)).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let expected =
        "every node must be on a path from an Input to an Output: Gain (node 4): it reaches no Output";
    for req in [
        validate_graph_req(composite, &graph),
        publish_composite_req(composite),
    ] {
        let (status, body) = call_with_body(&pool, OWNER, req).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body, expected);
    }
}

// A disabled node is stored with the draft and left out of everything else
// (decision 0022).
#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn disabled_nodes_are_saved_but_never_validated_or_published(pool: PgPool) {
    insert_users(&pool).await;
    let leaf = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(leaf)).await, StatusCode::OK);
    let never_published = saved_primitive_draft_named(&pool, OWNER, "Muted").await;
    let composite = saved_composite_draft(&pool, leaf).await;

    // A disabled copy of an unpublished leaf, fed by the Input.
    let mut graph: serde_json::Value = serde_json::from_str(&graph_using(leaf)).unwrap();
    graph["nodes"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({
            "node_kind": "primitive", "node_id": 4, "transform_id": never_published.0,
            "disabled": true
        }));
    graph["edges"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!(
            { "from_node_id": 2, "from_port": "signal", "to_node_id": 4, "to_port": "in" }
        ));
    let graph = graph.to_string();

    let (status, body) = call_with_body(&pool, OWNER, save_composite_req(composite, &graph)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let saved: String =
        sqlx::query_scalar("SELECT metadata FROM transform_draft WHERE transform_id = $1")
            .bind(composite.0)
            .fetch_one(&pool)
            .await
            .unwrap();
    let saved: serde_json::Value = serde_json::from_str(&saved).unwrap();
    assert_eq!(saved["nodes"][3]["disabled"], true);
    assert_eq!(saved["edges"].as_array().unwrap().len(), 3);

    for req in [
        validate_graph_req(composite, &graph),
        publish_composite_req(composite),
    ] {
        let (status, body) = call_with_body(&pool, OWNER, req).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let published: String =
        sqlx::query_scalar("SELECT metadata FROM transform_version WHERE transform_id = $1")
            .bind(composite.0)
            .fetch_one(&pool)
            .await
            .unwrap();
    let published: serde_json::Value = serde_json::from_str(&published).unwrap();
    assert_eq!(published["graph"]["nodes"].as_array().unwrap().len(), 3);
    assert_eq!(published["graph"]["edges"].as_array().unwrap().len(), 2);
    assert!(!published.to_string().contains("disabled"));
}
