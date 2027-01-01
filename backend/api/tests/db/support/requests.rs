use actix_web::test;
use domain::db::db_transform_draft::TransformDraftId;

use super::seed::graph_using;

pub fn publish_req(id: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/publish", id.0))
        .set_json(serde_json::json!({ "kind": "primitive" }))
}

pub fn publish_composite_req(id: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/publish", id.0))
        .set_json(serde_json::json!({ "kind": "composite" }))
}

pub fn validate_req(composite: TransformDraftId, leaf: TransformDraftId) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/validate-graph", composite.0))
        .set_json(serde_json::json!({ "graph_json": graph_using(leaf) }))
}

pub fn validate_graph_req(composite: TransformDraftId, graph_json: &str) -> test::TestRequest {
    test::TestRequest::post()
        .uri(&format!("/draft_transforms/{}/validate-graph", composite.0))
        .set_json(serde_json::json!({ "graph_json": graph_json }))
}

pub fn save_composite_req(composite: TransformDraftId, graph_json: &str) -> test::TestRequest {
    let graph: serde_json::Value = serde_json::from_str(graph_json).unwrap();
    test::TestRequest::put()
        .uri(&format!("/draft_transforms/{}/save", composite.0))
        .set_json(serde_json::json!({ "graph_definition": graph }))
}
