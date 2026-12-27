use domain::{
    db::db_source::{DbSource, DbSourceMeta, SourceId},
    domain_user::UserId,
    sources::source_info::SourceInfo,
    update_source_info_params::UpdateSourceInfoParams,
};
use sqlx::PgPool;

use super::sources_data_provider::SourcesDataProvider;

pub struct PostgresSourcesDataProvider {
    pool: PgPool,
}

impl PostgresSourcesDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait::async_trait]
impl SourcesDataProvider for PostgresSourcesDataProvider {
    async fn get_source(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<DbSource, String> {
        sqlx::query_as::<_, DbSource>(
            "SELECT source_id, name, extension, length_seconds, created_at FROM sources WHERE source_id = $1 AND owner_user_id = $2"
        )
        .bind(source_id)
        .bind(owner_user_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn get_all_source_metas(
        &self,
        owner_user_id: UserId,
    ) -> Result<Vec<DbSourceMeta>, String> {
        sqlx::query_as::<_, DbSourceMeta>(
            "SELECT source_id, name, extension, length_seconds, created_at FROM sources WHERE owner_user_id = $1 ORDER BY created_at DESC"
        )
        .bind(owner_user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn delete_source(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<(), String> {
        sqlx::query("DELETE FROM sources WHERE source_id = $1 AND owner_user_id = $2")
            .bind(source_id)
            .bind(owner_user_id)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    async fn insert_source(
        &self,
        source_info: SourceInfo,
        owner_user_id: UserId,
    ) -> Result<DbSource, String> {
        sqlx::query_as::<_, DbSource>(
            "INSERT INTO sources (name, extension, length_seconds, owner_user_id)
             VALUES ($1, $2, $3, $4)
             RETURNING source_id, name, extension, length_seconds, created_at",
        )
        .bind(&source_info.name)
        .bind(&source_info.extension)
        .bind(source_info.length)
        .bind(owner_user_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn update_source_info(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
        params: UpdateSourceInfoParams,
    ) -> Result<DbSource, String> {
        sqlx::query_as::<_, DbSource>(
            "UPDATE sources SET name = $2 WHERE source_id = $1 AND owner_user_id = $3
             RETURNING source_id, name, extension, length_seconds, created_at",
        )
        .bind(source_id)
        .bind(params.source_name)
        .bind(owner_user_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }
}
