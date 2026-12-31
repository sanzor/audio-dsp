use domain::{
    db::db_transform::{DbTransform, TransformId, TransformVersionNumber},
    domain_user::UserId,
    transforms::TransformSelector,
};
use sqlx::PgPool;

use crate::domain::data_error::DataError;
use crate::transform_grants::can_use::can_use_transform_sql;

use super::transforms_data_provider::TransformsDataProvider;

pub struct PostgresTransformsDataProvider {
    pool: PgPool,
}

impl PostgresTransformsDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[derive(sqlx::FromRow)]
struct DbTransformRow {
    transform_id: TransformId,
    name: String,
    description: Option<String>,
    icon: Option<String>,
    kind: String,
    source_code: Option<String>,
    wasm_bytecode: Option<Vec<u8>>,
    metadata: Option<String>,
    version: Option<TransformVersionNumber>,
    owner_user_id: UserId,
    created_at: chrono::DateTime<chrono::Utc>,
}

impl From<DbTransformRow> for DbTransform {
    fn from(row: DbTransformRow) -> Self {
        Self {
            transform_id: row.transform_id,
            name: row.name,
            description: row.description,
            icon: row.icon,
            kind: row.kind,
            source_code: row.source_code,
            wasm_bytecode: row.wasm_bytecode,
            metadata: row.metadata,
            version: row.version,
            owner_user_id: row.owner_user_id,
            created_at: row.created_at,
        }
    }
}

const TRANSFORM_ROW_COLUMNS: &str = "t.transform_id, t.name, t.description, t.icon, t.kind, v.source_code, v.wasm_bytecode, v.metadata, t.latest_version AS version, t.owner_user_id, t.created_at";
/// `transform` with the content of its latest version; NULL content if never
/// published.
const TRANSFORM_WITH_LATEST: &str = "transform t LEFT JOIN transform_version v ON v.transform_id = t.transform_id AND v.version = t.latest_version";

#[async_trait::async_trait]
impl TransformsDataProvider for PostgresTransformsDataProvider {
    async fn list_transform_summaries(
        &self,
        offset: i64,
        limit: i64,
    ) -> Result<(Vec<DbTransform>, i64), DataError> {
        #[derive(sqlx::FromRow)]
        struct Row {
            transform_id: TransformId,
            name: String,
            description: Option<String>,
            icon: Option<String>,
            kind: String,
            source_code: Option<String>,
            wasm_bytecode: Option<Vec<u8>>,
            metadata: Option<String>,
            version: Option<TransformVersionNumber>,
            owner_user_id: UserId,
            created_at: chrono::DateTime<chrono::Utc>,
            total: i64,
        }

        let rows = sqlx::query_as::<_, Row>(&format!(
            r#"
            SELECT {TRANSFORM_ROW_COLUMNS}, COUNT(*) OVER () AS total
            FROM {TRANSFORM_WITH_LATEST}
            ORDER BY t.created_at DESC LIMIT $1 OFFSET $2
            "#,
        ))
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await?;

        let total = rows.first().map(|r| r.total).unwrap_or(0);
        let transforms = rows
            .into_iter()
            .map(|r| DbTransform {
                transform_id: r.transform_id,
                name: r.name,
                description: r.description,
                icon: r.icon,
                kind: r.kind,
                source_code: r.source_code,
                wasm_bytecode: r.wasm_bytecode,
                metadata: r.metadata,
                version: r.version,
                owner_user_id: r.owner_user_id,
                created_at: r.created_at,
            })
            .collect();

        Ok((transforms, total))
    }

    async fn get_transforms_for_workspace_and_user(
        &self,
        user_id: UserId,
        _workspace_id: domain::db::WorkspaceId,
    ) -> Result<Vec<DbTransform>, DataError> {
        let rows = sqlx::query_as::<_, DbTransformRow>(&format!(
            r#"
            SELECT {TRANSFORM_ROW_COLUMNS}
            FROM {TRANSFORM_WITH_LATEST}
            WHERE {can_use}
            ORDER BY t.created_at DESC
            "#,
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(DbTransform::from).collect())
    }

    async fn get_published_transforms_for_workspace_and_user(
        &self,
        user_id: UserId,
        _workspace_id: domain::db::WorkspaceId,
    ) -> Result<Vec<DbTransform>, DataError> {
        let rows = sqlx::query_as::<_, DbTransformRow>(&format!(
            r#"
            SELECT {TRANSFORM_ROW_COLUMNS}
            FROM {TRANSFORM_WITH_LATEST}
            WHERE t.latest_version IS NOT NULL
              AND {can_use}
            ORDER BY t.created_at DESC
            "#,
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(DbTransform::from).collect())
    }

    async fn get_transforms(
        &self,
        selectors: &[TransformSelector],
    ) -> Result<Vec<DbTransform>, DataError> {
        if selectors.is_empty() {
            return Ok(Vec::new());
        }

        let ids: Vec<TransformId> = selectors.iter().map(|s| s.id).collect();
        let versions: Vec<Option<TransformVersionNumber>> =
            selectors.iter().map(|s| s.version).collect();

        // Content comes from the version row; what all versions share (name,
        // description, icon, kind, owner, creation time) from `transform`.
        // A never-published transform has no version row to join.
        let rows = sqlx::query_as::<_, DbTransformRow>(
            r#"
            SELECT DISTINCT ON (v.transform_id, v.version)
                   t.transform_id, t.name, t.description, t.icon, t.kind, v.source_code,
                   v.wasm_bytecode, v.metadata, v.version, t.owner_user_id, t.created_at
            FROM unnest($1::bigint[], $2::int[]) AS wanted(transform_id, version)
            JOIN transform t ON t.transform_id = wanted.transform_id
            JOIN transform_version v
              ON v.transform_id = t.transform_id
             AND v.version = COALESCE(wanted.version, t.latest_version)
            "#,
        )
        .bind(ids)
        .bind(versions)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(DbTransform::from).collect())
    }

    async fn get_transform_owner(&self, id: TransformId) -> Result<UserId, DataError> {
        sqlx::query_scalar::<_, UserId>(
            "SELECT owner_user_id FROM transform WHERE transform_id = $1",
        )
        .bind(id)
        .fetch_one(&self.pool)
        .await
        .map_err(DataError::from)
    }

    async fn can_use_transform(&self, user_id: UserId, id: TransformId) -> Result<bool, DataError> {
        sqlx::query_scalar::<_, bool>(&format!(
            "SELECT EXISTS (SELECT 1 FROM transform t WHERE t.transform_id = $2 AND {can_use})",
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user_id)
        .bind(id)
        .fetch_one(&self.pool)
        .await
        .map_err(DataError::from)
    }

    async fn list_accessible_transform_ids(
        &self,
        user_id: UserId,
    ) -> Result<Vec<TransformId>, DataError> {
        sqlx::query_scalar::<_, TransformId>(&format!(
            "SELECT t.transform_id FROM transform t WHERE {can_use}",
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(DataError::from)
    }

    async fn delete_transform(&self, id: TransformId) -> Result<(), DataError> {
        // Draft deletion is only allowed for transforms that have never been
        // published — a published transform may already be referenced by
        // editor graphs (graph_state stores a bare transform_id with no
        // version pin), so deleting it out from under them is not safe.
        // "Published" is `latest_version IS NOT NULL`, composites included;
        // the delete would cascade to every stored version (decision 0021).
        // See agents/decisions/0002-transform-draft-lifecycle-decisions.md.
        let is_published: bool = sqlx::query_scalar(
            "SELECT latest_version IS NOT NULL FROM transform WHERE transform_id = $1",
        )
        .bind(id)
        .fetch_one(&self.pool)
        .await?;

        if is_published {
            return Err(DataError::Conflict(
                "transform has been published at least once and cannot be deleted".to_string(),
            ));
        }

        // transform_draft, transform_ticket (-> transform_resource) all have
        // ON DELETE CASCADE from transform already.
        // The condition again, so a publish that lands in between keeps its row.
        let result = sqlx::query(
            r#"DELETE FROM transform WHERE transform_id = $1 AND latest_version IS NULL"#,
        )
        .bind(id)
        .execute(&self.pool)
        .await?;

        if result.rows_affected() == 0 {
            return Err(DataError::NotFound);
        }

        Ok(())
    }
}
