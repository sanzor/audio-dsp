use domain::{
    db::{
        db_region_set::RegionSetId,
        db_track::{DbTrack, TrackId},
    },
    raw_track::TrackInfo,
    update_track_info_params::UpdateTrackInfoParams,
};
use sqlx::PgPool;

use super::tracks_data_provider::TracksDataProvider;
use crate::subtree_copy::{copy_region_set_tree, RegionSetCopy};

pub struct PostgresTracksDataProvider {
    pool: PgPool,
}

impl PostgresTracksDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait::async_trait]
impl TracksDataProvider for PostgresTracksDataProvider {
    async fn get_track(&self, track_id: &TrackId, workspace_id: i32) -> Result<DbTrack, String> {
        sqlx::query_as::<_, DbTrack>(
            "SELECT track_id, name, extension, length_seconds, created_at FROM tracks WHERE track_id = $1 AND workspace_id = $2"
        )
        .bind(track_id)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn get_all_track_metas(&self, workspace_id: i32) -> Result<Vec<DbTrack>, String> {
        sqlx::query_as::<_, DbTrack>(
            "SELECT track_id, name, extension, length_seconds, created_at FROM tracks WHERE workspace_id = $1 ORDER BY created_at DESC"
        )
        .bind(workspace_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn delete_track(&self, track_id: &TrackId, workspace_id: i32) -> Result<(), String> {
        sqlx::query("DELETE FROM tracks WHERE track_id = $1 AND workspace_id = $2")
            .bind(track_id)
            .bind(workspace_id)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    async fn insert_track(
        &self,
        track_info: TrackInfo,
        workspace_id: i32,
    ) -> Result<DbTrack, String> {
        sqlx::query_as::<_, DbTrack>(
            "INSERT INTO tracks (name, extension, length_seconds, workspace_id)
             VALUES ($1, $2, $3, $4)
             RETURNING track_id, name, extension, length_seconds, created_at",
        )
        .bind(&track_info.name)
        .bind(&track_info.extension)
        .bind(track_info.length)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn copy_track(
        &self,
        source_track_id: &TrackId,
        new_name: &str,
        workspace_id: i32,
    ) -> Result<DbTrack, String> {
        let mut tx = self.pool.begin().await.map_err(|e| e.to_string())?;

        // Zero rows (-> RowNotFound) unless the source is in the workspace,
        // which is also where the copy goes.
        let track = sqlx::query_as::<_, DbTrack>(
            "INSERT INTO tracks (name, extension, length_seconds, workspace_id)
             SELECT $1, extension, length_seconds, workspace_id FROM tracks WHERE track_id = $2 AND workspace_id = $3
             RETURNING track_id, name, extension, length_seconds, created_at",
        )
        .bind(new_name)
        .bind(source_track_id)
        .bind(workspace_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        let region_set_ids: Vec<RegionSetId> = sqlx::query_scalar(
            "SELECT region_set_id FROM region_sets WHERE track_id = $1
             ORDER BY created_at, region_set_id",
        )
        .bind(source_track_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        for source_region_set_id in region_set_ids {
            copy_region_set_tree(
                &mut tx,
                RegionSetCopy {
                    source_region_set_id,
                    destination_track_id: track.track_id,
                    name: None,
                },
            )
            .await
            .map_err(|e| e.to_string())?;
        }

        tx.commit().await.map_err(|e| e.to_string())?;
        Ok(track)
    }

    async fn update_track_info(
        &self,
        track_id: &TrackId,
        params: UpdateTrackInfoParams,
        workspace_id: i32,
    ) -> Result<DbTrack, String> {
        sqlx::query_as::<_, DbTrack>(
            "UPDATE tracks SET name = $2 WHERE track_id = $1 AND workspace_id = $3
             RETURNING track_id, name, extension, length_seconds, created_at",
        )
        .bind(track_id)
        .bind(params.track_name)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }
}
