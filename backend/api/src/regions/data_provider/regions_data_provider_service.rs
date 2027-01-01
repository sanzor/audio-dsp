use domain::{
    db::{
        db_region::{DbRegion, RegionId},
        db_region_set::{DbRegionSet, RegionSetId},
    },
    regions::{
        add_region_params::AddRegionParams, copy_region_params::CopyRegionParams,
        delete_region_params::DeleteRegionParams, edit_region_params::EditRegionParams,
    },
};
use sqlx::PgPool;

use super::regions_data_provider::RegionsDataProvider;
use crate::subtree_copy::{copy_region_tree, RegionCopy};

pub struct PostgresRegionsDataProvider {
    pool: PgPool,
}

impl PostgresRegionsDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait::async_trait]
impl RegionsDataProvider for PostgresRegionsDataProvider {
    async fn get_region(
        &self,
        region_id: &RegionId,
        workspace_id: i32,
    ) -> Result<DbRegion, String> {
        sqlx::query_as::<_, DbRegion>(
            r#"
            SELECT r.region_id, r.region_set_id, r.name, r.start_time_seconds, r.end_time_seconds, r.created_at
            FROM regions r
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE r.region_id = $1 AND t.workspace_id = $2
            "#,
        )
        .bind(region_id)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn get_region_set(
        &self,
        set_id: &RegionSetId,
        workspace_id: i32,
    ) -> Result<DbRegionSet, String> {
        sqlx::query_as::<_, DbRegionSet>(
            r#"
            SELECT rs.region_set_id, rs.track_id, rs.name, rs.track_length_seconds, rs.created_at
            FROM region_sets rs
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE rs.region_set_id = $1 AND t.workspace_id = $2
            "#,
        )
        .bind(set_id)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn get_regions_for_region_set(
        &self,
        set_id: &RegionSetId,
        workspace_id: i32,
    ) -> Result<Vec<DbRegion>, String> {
        sqlx::query_as::<_, DbRegion>(
            r#"
            SELECT r.region_id, r.region_set_id, r.name, r.start_time_seconds, r.end_time_seconds, r.created_at
            FROM regions r
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE r.region_set_id = $1 AND t.workspace_id = $2
            ORDER BY r.start_time_seconds ASC
            "#,
        )
        .bind(set_id)
        .bind(workspace_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn add_region(&self, params: AddRegionParams) -> Result<DbRegion, String> {
        sqlx::query_as::<_, DbRegion>(
            r#"
            INSERT INTO regions (region_set_id, name, start_time_seconds, end_time_seconds)
            VALUES ($1, $2, $3, $4)
            RETURNING region_id, region_set_id, name, start_time_seconds, end_time_seconds, created_at
            "#,
        )
        .bind(params.region_set_id)
        .bind(params.name)
        .bind(params.start_time)
        .bind(params.end_time)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn edit_region(
        &self,
        params: EditRegionParams,
        workspace_id: i32,
    ) -> Result<DbRegion, String> {
        sqlx::query_as::<_, DbRegion>(
            r#"
            UPDATE regions r
            SET
              name = COALESCE($2, r.name),
              start_time_seconds = COALESCE($3, r.start_time_seconds),
              end_time_seconds = COALESCE($4, r.end_time_seconds)
            FROM region_sets rs
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE r.region_id = $1 AND rs.region_set_id = r.region_set_id AND t.workspace_id = $5
            RETURNING r.region_id, r.region_set_id, r.name, r.start_time_seconds, r.end_time_seconds, r.created_at
            "#,
        )
        .bind(params.region_id)
        .bind(params.name)
        .bind(params.start_time)
        .bind(params.end_time)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn delete_region(
        &self,
        params: DeleteRegionParams,
        workspace_id: i32,
    ) -> Result<(), String> {
        sqlx::query(
            r#"
            DELETE FROM regions r
            USING region_sets rs, tracks t
            WHERE r.region_id = $1 AND rs.region_set_id = r.region_set_id
              AND t.track_id = rs.track_id AND t.workspace_id = $2
            "#,
        )
        .bind(params.region_id)
        .bind(workspace_id)
        .execute(&self.pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    async fn copy_region(
        &self,
        params: CopyRegionParams,
        workspace_id: i32,
    ) -> Result<DbRegion, String> {
        let mut tx = self.pool.begin().await.map_err(|e| e.to_string())?;

        // The source and the destination region set must both belong to the
        // caller's workspace.
        let source_region_id: RegionId = sqlx::query_scalar(
            r#"
            SELECT r.region_id
            FROM regions r
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE r.region_id = $1 AND r.region_set_id = $2 AND t.workspace_id = $3
            "#,
        )
        .bind(params.source_region_id)
        .bind(params.source_region_set_id)
        .bind(workspace_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let destination_region_set_id: RegionSetId = sqlx::query_scalar(
            r#"
            SELECT rs.region_set_id
            FROM region_sets rs
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE rs.region_set_id = $1 AND t.workspace_id = $2
            "#,
        )
        .bind(params.destination_region_set_id)
        .bind(workspace_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let region = copy_region_tree(
            &mut tx,
            RegionCopy {
                source_region_id,
                destination_region_set_id,
                name: Some(&params.region_copy_name),
            },
        )
        .await
        .map_err(|e| e.to_string())?;

        tx.commit().await.map_err(|e| e.to_string())?;
        Ok(region)
    }
}
