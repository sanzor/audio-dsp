use domain::{
    db::{
        db_region::{DbRegion, RegionId},
        db_region_set::{DbRegionSet, RegionSetId},
        db_track::{DbTrack, TrackId},
    },
    region_set::{
        copy_region_set_params::CopyRegionSetParams,
        create_region_set_params::CreateRegionSetParams,
        edit_region_set_params::EditRegionSetParams,
    },
};
use sqlx::PgPool;

use super::region_sets_data_provider::RegionSetsDataProvider;

pub struct PostgresRegionSetsDataProvider {
    pool: PgPool,
}

impl PostgresRegionSetsDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait::async_trait]
impl RegionSetsDataProvider for PostgresRegionSetsDataProvider {
    async fn get_track(&self, track_id: &TrackId, workspace_id: i32) -> Result<DbTrack, String> {
        sqlx::query_as::<_, DbTrack>(
            r#"
            SELECT track_id, name, extension, length_seconds, created_at
            FROM tracks
            WHERE track_id = $1 AND workspace_id = $2
            "#,
        )
        .bind(track_id)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn create_region_set(
        &self,
        params: CreateRegionSetParams,
    ) -> Result<DbRegionSet, String> {
        let name = params.name.unwrap_or_else(|| "New Region Set".to_string());

        sqlx::query_as::<_, DbRegionSet>(
            r#"
            INSERT INTO region_sets (track_id, name, track_length_seconds)
            VALUES ($1, $2, $3)
            RETURNING region_set_id, track_id, name, track_length_seconds, created_at
            "#,
        )
        .bind(params.track_id)
        .bind(name)
        .bind(params.track_length)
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

    async fn get_region_sets_for_track(
        &self,
        track_id: &TrackId,
        workspace_id: i32,
    ) -> Result<Vec<DbRegionSet>, String> {
        sqlx::query_as::<_, DbRegionSet>(
            r#"
            SELECT rs.region_set_id, rs.track_id, rs.name, rs.track_length_seconds, rs.created_at
            FROM region_sets rs
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE rs.track_id = $1 AND t.workspace_id = $2
            ORDER BY rs.created_at DESC
            "#,
        )
        .bind(track_id)
        .bind(workspace_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn get_region_sets(&self, workspace_id: i32) -> Result<Vec<DbRegionSet>, String> {
        sqlx::query_as::<_, DbRegionSet>(
            r#"
            SELECT rs.region_set_id, rs.track_id, rs.name, rs.track_length_seconds, rs.created_at
            FROM region_sets rs
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE t.workspace_id = $1
            ORDER BY rs.created_at DESC
            "#,
        )
        .bind(workspace_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn edit_region_set(
        &self,
        params: EditRegionSetParams,
        workspace_id: i32,
    ) -> Result<DbRegionSet, String> {
        let Some(name) = params.name else {
            return self
                .get_region_set(&params.region_set_id, workspace_id)
                .await;
        };

        sqlx::query_as::<_, DbRegionSet>(
            r#"
            UPDATE region_sets rs
            SET name = $2
            FROM tracks t
            WHERE rs.region_set_id = $1 AND t.track_id = rs.track_id AND t.workspace_id = $3
            RETURNING rs.region_set_id, rs.track_id, rs.name, rs.track_length_seconds, rs.created_at
            "#,
        )
        .bind(params.region_set_id)
        .bind(name)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn delete_region_set(
        &self,
        set_id: &RegionSetId,
        workspace_id: i32,
    ) -> Result<(), String> {
        sqlx::query(
            r#"
            DELETE FROM region_sets rs
            USING tracks t
            WHERE rs.region_set_id = $1 AND t.track_id = rs.track_id AND t.workspace_id = $2
            "#,
        )
        .bind(set_id)
        .bind(workspace_id)
        .execute(&self.pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    async fn copy_region_set(
        &self,
        params: CopyRegionSetParams,
        workspace_id: i32,
    ) -> Result<DbRegionSet, String> {
        let mut tx = self.pool.begin().await.map_err(|e| e.to_string())?;

        let source_set = sqlx::query_as::<_, DbRegionSet>(
            r#"
            SELECT rs.region_set_id, rs.track_id, rs.name, rs.track_length_seconds, rs.created_at
            FROM region_sets rs
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE rs.region_set_id = $1 AND t.workspace_id = $2
            "#,
        )
        .bind(&params.region_set_id)
        .bind(workspace_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let new_set = sqlx::query_as::<_, DbRegionSet>(
            r#"
            INSERT INTO region_sets (track_id, name, track_length_seconds)
            VALUES ($1, $2, $3)
            RETURNING region_set_id, track_id, name, track_length_seconds, created_at
            "#,
        )
        .bind(&source_set.track_id)
        .bind(&params.region_set_name)
        .bind(source_set.track_length_seconds)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let source_regions = sqlx::query_as::<_, DbRegion>(
            r#"
            SELECT region_id, region_set_id, name, start_time_seconds, end_time_seconds, created_at
            FROM regions
            WHERE region_set_id = $1
            ORDER BY start_time_seconds ASC
            "#,
        )
        .bind(&params.region_set_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        for region in source_regions {
            sqlx::query(
                r#"
                INSERT INTO regions (region_set_id, name, start_time_seconds, end_time_seconds)
                VALUES ($1, $2, $3, $4)
                "#,
            )
            .bind(new_set.region_set_id)
            .bind(region.name)
            .bind(region.start_time_seconds)
            .bind(region.end_time_seconds)
            .execute(&mut *tx)
            .await
            .map_err(|e| e.to_string())?;
        }

        tx.commit().await.map_err(|e| e.to_string())?;
        Ok(new_set)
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
}
