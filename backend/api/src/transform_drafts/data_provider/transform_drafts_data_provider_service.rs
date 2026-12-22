use domain::{
    db::{
        db_transform::{DbTransform, TransformId},
        db_transform_draft::{DbTransformDraft, TransformDraftId},
    },
    domain_user::UserId,
};
use sqlx::PgPool;

use crate::domain::data_error::DataError;
use crate::transform_grants::can_use::can_use_transform_sql;

use super::transform_drafts_data_provider::{CompiledPrimitiveDraft, TransformDraftsDataProvider};

pub struct PostgresTransformDraftsDataProvider {
    pool: PgPool,
}

impl PostgresTransformDraftsDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[derive(sqlx::FromRow)]
struct DbTransformDraftRow {
    transform_id: TransformDraftId,
    source_code: Option<String>,
    wasm_bytecode: Option<Vec<u8>>,
    wasm_source_code: Option<String>,
    name: Option<String>,
    description: Option<String>,
    kind: String,
    metadata: Option<String>,
}

impl From<DbTransformDraftRow> for DbTransformDraft {
    fn from(row: DbTransformDraftRow) -> Self {
        Self {
            transform_id: row.transform_id,
            source_code: row.source_code,
            wasm_bytecode: row.wasm_bytecode,
            wasm_source_code: row.wasm_source_code,
            name: row.name,
            description: row.description,
            kind: row.kind,
            metadata: row.metadata,
        }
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
            owner_user_id: row.owner_user_id,
            created_at: row.created_at,
        }
    }
}

const TRANSFORM_ROW_COLUMNS_BARE: &str = "transform_id, name, description, icon, kind, source_code, wasm_bytecode, metadata, owner_user_id, created_at";
const DRAFT_ROW_COLUMNS: &str =
    "transform_id, source_code, wasm_bytecode, wasm_source_code, name, description, kind, metadata";

#[async_trait::async_trait]
impl TransformDraftsDataProvider for PostgresTransformDraftsDataProvider {
    async fn insert_transform_draft(
        &self,
        name: String,
        description: Option<String>,
        icon: Option<String>,
        kind: String,
        owner_user_id: UserId,
    ) -> Result<DbTransformDraft, DataError> {
        let mut tx = self.pool.begin().await?;

        let transform_id: TransformId = sqlx::query_scalar(
            r#"INSERT INTO transform (name, description, icon, kind, owner_user_id, source_code, wasm_bytecode, metadata)
               VALUES ($1, $2, $3, $4, $5, NULL, NULL, NULL)
               RETURNING transform_id"#,
        )
        .bind(&name)
        .bind(&description)
        .bind(&icon)
        .bind(&kind)
        .bind(owner_user_id)
        .fetch_one(&mut *tx)
        .await?;

        let row = sqlx::query_as::<_, DbTransformDraftRow>(&format!(
            r#"
            INSERT INTO transform_draft (transform_id, source_code, name, description, kind, metadata)
            VALUES ($1, NULL, $2, $3, $4, NULL)
            RETURNING {DRAFT_ROW_COLUMNS}
            "#,
        ))
        .bind(TransformDraftId::from(transform_id))
        .bind(&name)
        .bind(&description)
        .bind(&kind)
        .fetch_one(&mut *tx)
        .await?;

        // Decision 0014: every transform starts usable by everyone (never
        // editable -- edits stay owner-only).
        sqlx::query(
            r#"INSERT INTO transform_grants (transform_id, grantee_kind, granted_by)
               VALUES ($1, 'everyone', $2)"#,
        )
        .bind(transform_id)
        .bind(owner_user_id)
        .execute(&mut *tx)
        .await?;

        tx.commit().await?;

        Ok(row.into())
    }

    async fn get_transform_draft(
        &self,
        id: TransformDraftId,
    ) -> Result<DbTransformDraft, DataError> {
        let row = sqlx::query_as::<_, DbTransformDraftRow>(&format!(
            r#"SELECT {DRAFT_ROW_COLUMNS} FROM transform_draft WHERE transform_id = $1"#,
        ))
        .bind(id)
        .fetch_one(&self.pool)
        .await?;

        Ok(row.into())
    }

    async fn get_transform_drafts(
        &self,
        ids: &[TransformDraftId],
    ) -> Result<Vec<DbTransformDraft>, DataError> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let rows = sqlx::query_as::<_, DbTransformDraftRow>(&format!(
            r#"SELECT {DRAFT_ROW_COLUMNS} FROM transform_draft WHERE transform_id = ANY($1)"#,
        ))
        .bind(ids)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(DbTransformDraft::from).collect())
    }

    async fn get_transform_owner(&self, id: TransformDraftId) -> Result<UserId, DataError> {
        sqlx::query_scalar::<_, UserId>(
            "SELECT owner_user_id FROM transform WHERE transform_id = $1",
        )
        .bind(id)
        .fetch_one(&self.pool)
        .await
        .map_err(DataError::from)
    }

    async fn delete_transform_draft(&self, id: TransformDraftId) -> Result<(), DataError> {
        // Same guard and cascade as
        // `PostgresTransformsDataProvider::delete_transform` — kept as this
        // provider's own SQL (not a call through to that trait) so this
        // slice has no runtime dependency on the published-transform data
        // provider. See `TransformDraftId`'s doc comment for why a draft
        // and its transform share the same underlying row/guard.
        let is_published: bool = sqlx::query_scalar(
            "SELECT COALESCE(octet_length(wasm_bytecode), 0) > 0 FROM transform WHERE transform_id = $1",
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
        let result = sqlx::query(r#"DELETE FROM transform WHERE transform_id = $1"#)
            .bind(id)
            .execute(&self.pool)
            .await?;

        if result.rows_affected() == 0 {
            return Err(DataError::NotFound);
        }

        Ok(())
    }

    async fn get_published_transforms(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<Vec<DbTransform>, DataError> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let rows = sqlx::query_as::<_, DbTransformRow>(&format!(
            r#"SELECT {TRANSFORM_ROW_COLUMNS_BARE} FROM transform t
               WHERE t.transform_id = ANY($2) AND t.metadata IS NOT NULL AND {can_use}"#,
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user)
        .bind(ids)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(DbTransform::from).collect())
    }

    async fn get_usable_primitive_drafts_with_binary(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<Vec<DbTransformDraft>, DataError> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let rows = sqlx::query_as::<_, DbTransformDraftRow>(&format!(
            r#"SELECT {DRAFT_ROW_COLUMNS} FROM transform_draft
               WHERE transform_id = ANY($2)
                 AND kind = 'primitive'
                 AND wasm_bytecode IS NOT NULL
                 AND metadata IS NOT NULL
                 AND transform_id IN (SELECT t.transform_id FROM transform t WHERE {can_use})"#,
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user)
        .bind(ids)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.into_iter().map(DbTransformDraft::from).collect())
    }

    async fn can_use_transform_draft(
        &self,
        user: UserId,
        id: TransformDraftId,
    ) -> Result<bool, DataError> {
        sqlx::query_scalar::<_, bool>(&format!(
            r#"SELECT EXISTS (
                 SELECT 1 FROM transform t
                 JOIN transform_draft d ON d.transform_id = t.transform_id
                 WHERE t.transform_id = $2 AND {can_use}
               )"#,
            can_use = can_use_transform_sql("$1"),
        ))
        .bind(user)
        .bind(id)
        .fetch_one(&self.pool)
        .await
        .map_err(DataError::from)
    }

    async fn save_primitive_draft(
        &self,
        id: TransformDraftId,
        source_code: String,
        compiled: CompiledPrimitiveDraft,
        name: Option<String>,
        description: Option<String>,
    ) -> Result<DbTransformDraft, DataError> {
        // Precedence (subtle, spelled out here since it's easy to get
        // backwards): caller-supplied `name`/`description` ($7/$8) win when
        // present — that's explicit user intent from the properties panel,
        // folded into this same Save call as of
        // agents/decisions/0012-draft-name-description-editable.md. Absence
        // ($7/$8 are NULL) means "this call isn't touching the name", so it
        // falls back to whatever the row already has. Only if the row
        // somehow has no name yet (shouldn't happen on the common path,
        // since `insert_transform_draft` always writes one at creation) does
        // it fall back further to the freshly-compiled metadata ($4/$5) as a
        // last-resort seed.
        let row = sqlx::query_as::<_, DbTransformDraftRow>(&format!(
            r#"
            UPDATE transform_draft
            SET source_code = $2,
                wasm_bytecode = $3,
                wasm_source_code = $2,
                name = COALESCE($7, transform_draft.name, $4),
                description = COALESCE($8, transform_draft.description, $5),
                metadata = $6,
                updated_at = now()
            WHERE transform_id = $1
            RETURNING {DRAFT_ROW_COLUMNS}
            "#,
        ))
        .bind(id)
        .bind(&source_code)
        .bind(compiled.wasm_bytecode)
        .bind(compiled.name)
        .bind(compiled.description)
        .bind(compiled.metadata)
        .bind(&name)
        .bind(&description)
        .fetch_one(&self.pool)
        .await?;

        Ok(row.into())
    }

    async fn save_composite_draft(
        &self,
        id: TransformDraftId,
        graph_json: String,
        name: Option<String>,
        description: Option<String>,
    ) -> Result<DbTransformDraft, DataError> {
        self.save_draft_row(id, None, Some(graph_json), name, description)
            .await
    }

    async fn publish_composite_transform(
        &self,
        id: TransformDraftId,
        name: String,
        description: Option<String>,
        metadata: String,
    ) -> Result<DbTransform, DataError> {
        // `is_default = true` is the "granted to everyone" marker: every
        // published transform is usable by all users until leases exist.
        // Nothing reads it yet; don't drop it (decision 0013).
        let row = sqlx::query_as::<_, DbTransformRow>(&format!(
            r#"
            UPDATE transform
            SET name = $2, description = $3, metadata = $4, is_default = true
            WHERE transform_id = $1
            RETURNING {TRANSFORM_ROW_COLUMNS_BARE}
            "#,
        ))
        .bind(id)
        .bind(&name)
        .bind(&description)
        .bind(&metadata)
        .fetch_one(&self.pool)
        .await?;

        Ok(row.into())
    }

    async fn publish_compiled_transform(
        &self,
        id: TransformDraftId,
        wasm_bytecode: Vec<u8>,
        source_code: String,
        name: String,
        description: Option<String>,
        metadata: String,
    ) -> Result<DbTransform, DataError> {
        // `is_default = true` is the "granted to everyone" marker: every
        // published transform is usable by all users until leases exist.
        // Nothing reads it yet; don't drop it (decision 0013).
        let row = sqlx::query_as::<_, DbTransformRow>(&format!(
            r#"
            UPDATE transform
            SET name = $2, description = $3, source_code = $4, wasm_bytecode = $5, metadata = $6, is_default = true
            WHERE transform_id = $1
            RETURNING {TRANSFORM_ROW_COLUMNS_BARE}
            "#,
        ))
        .bind(id)
        .bind(&name)
        .bind(&description)
        .bind(&source_code)
        .bind(&wasm_bytecode)
        .bind(&metadata)
        .fetch_one(&self.pool)
        .await?;

        Ok(row.into())
    }
}
impl PostgresTransformDraftsDataProvider {
    /// Composite Save's structural graph update. Primitive Save has a
    /// separate path because it may atomically replace its compiled
    /// snapshot. `name`/`description` follow the same "caller override wins,
    /// absence leaves existing value untouched" precedence as
    /// `save_primitive_draft` — just with no compiled-metadata fallback
    /// tier, since a composite draft never compiles.
    async fn save_draft_row(
        &self,
        id: TransformDraftId,
        source_code: Option<String>,
        graph_json: Option<String>,
        name: Option<String>,
        description: Option<String>,
    ) -> Result<DbTransformDraft, DataError> {
        let row = sqlx::query_as::<_, DbTransformDraftRow>(&format!(
            r#"
            UPDATE transform_draft
            SET source_code = COALESCE($2, source_code),
                metadata = COALESCE($3, metadata),
                name = COALESCE($4, transform_draft.name),
                description = COALESCE($5, transform_draft.description),
                updated_at = now()
            WHERE transform_id = $1
            RETURNING {DRAFT_ROW_COLUMNS}
            "#,
        ))
        .bind(id)
        .bind(&source_code)
        .bind(&graph_json)
        .bind(&name)
        .bind(&description)
        .fetch_one(&self.pool)
        .await?;

        Ok(row.into())
    }
}
