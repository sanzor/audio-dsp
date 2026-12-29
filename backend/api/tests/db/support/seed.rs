use api::transform_drafts::data_provider::transform_drafts_data_provider::{
    CompiledPrimitiveDraft, TransformDraftsDataProvider,
};
use api::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use domain::db::db_transform_draft::TransformDraftId;
use domain::domain_user::UserId;
use sqlx::PgPool;

pub const OWNER: UserId = 1;
pub const OTHER: UserId = 2;

pub async fn insert_users(pool: &PgPool) {
    insert_user(pool, OWNER, "owner").await;
    insert_user(pool, OTHER, "other").await;
}

pub async fn insert_user(pool: &PgPool, user: UserId, name: &str) {
    sqlx::query("INSERT INTO users (user_id, email, name) VALUES ($1, $2, $3)")
        .bind(user)
        .bind(format!("{name}@test"))
        .bind(name)
        .execute(pool)
        .await
        .unwrap();
}

/// A workspace owned (and joined as `owner`) by `owner`.
pub async fn workspace(pool: &PgPool, owner: UserId, name: &str) -> i32 {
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

pub async fn member(pool: &PgPool, workspace_id: i32, user: UserId, role: &str) {
    sqlx::query("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)")
        .bind(workspace_id)
        .bind(user)
        .bind(role)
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
