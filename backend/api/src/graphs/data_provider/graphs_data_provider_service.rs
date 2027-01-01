use domain::{
    db::{
        db_graph::{DbGraph, GraphId},
        db_region::RegionId,
    },
    graphs::{
        add_graph_params::AddGraphParams, copy_graph_params::CopyGraphParams,
        delete_graph_params::DeleteGraphParams, edit_graph_params::EditGraphParams,
        save_graph_state_params::SaveGraphStateParams,
    },
};
use sqlx::PgPool;

use crate::domain::data_error::DataError;

use super::graphs_data_provider::GraphsDataProvider;

pub struct PostgresGraphsDataProvider {
    pool: PgPool,
}

impl PostgresGraphsDataProvider {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait::async_trait]
impl GraphsDataProvider for PostgresGraphsDataProvider {
    async fn create_graph(
        &self,
        params: AddGraphParams,
        workspace_id: i32,
    ) -> Result<DbGraph, String> {
        sqlx::query_as::<_, DbGraph>(
            r#"
            INSERT INTO graphs (region_id, name)
            SELECT r.region_id, $2
            FROM regions r
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE r.region_id = $1 AND t.workspace_id = $3
            RETURNING graph_id, region_id, name, graph_state, version, created_at, updated_at
            "#,
        )
        .bind(params.region_id)
        .bind(params.name)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn copy_graph(
        &self,
        params: CopyGraphParams,
        workspace_id: i32,
    ) -> Result<DbGraph, String> {
        let mut tx = self.pool.begin().await.map_err(|e| e.to_string())?;

        // Both the source graph and the destination region must belong to
        // the caller's workspace, or the INSERT...SELECT yields zero rows.
        let copied_graph = sqlx::query_as::<_, DbGraph>(
            r#"
            INSERT INTO graphs (region_id, name, graph_state, version, updated_at)
            SELECT $2, $3, g.graph_state, 1, now()
            FROM graphs g
            JOIN regions r ON r.region_id = g.region_id
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE g.graph_id = $1 AND t.workspace_id = $4
              AND EXISTS (
                SELECT 1
                FROM regions dr
                JOIN region_sets drs ON drs.region_set_id = dr.region_set_id
                JOIN tracks dt ON dt.track_id = drs.track_id
                WHERE dr.region_id = $2 AND dt.workspace_id = $4
              )
            RETURNING graph_id, region_id, name, graph_state, version, created_at, updated_at
            "#,
        )
        .bind(params.source_graph_id)
        .bind(params.destination_region_id)
        .bind(params.copy_name)
        .bind(workspace_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| e.to_string())?;

        tx.commit().await.map_err(|e| e.to_string())?;

        Ok(copied_graph)
    }

    async fn edit_graph(
        &self,
        params: EditGraphParams,
        workspace_id: i32,
    ) -> Result<DbGraph, String> {
        sqlx::query_as::<_, DbGraph>(
            r#"
            UPDATE graphs g
            SET name = COALESCE($2, g.name),
                updated_at = now()
            FROM regions r
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE g.graph_id = $1 AND r.region_id = g.region_id AND t.workspace_id = $3
            RETURNING g.graph_id, g.region_id, g.name, g.graph_state, g.version, g.created_at, g.updated_at
            "#,
        )
        .bind(params.graph_id)
        .bind(params.name)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn save_graph_state(
        &self,
        params: SaveGraphStateParams,
        workspace_id: i32,
    ) -> Result<DbGraph, DataError> {
        let saved = sqlx::query_as::<_, DbGraph>(
            r#"
            UPDATE graphs g
            SET graph_state = $2,
                version = g.version + 1,
                updated_at = now()
            FROM regions r
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE g.graph_id = $1 AND r.region_id = g.region_id AND t.workspace_id = $3
            RETURNING g.graph_id, g.region_id, g.name, g.graph_state, g.version, g.created_at, g.updated_at
            "#,
        )
        .bind(params.graph_id)
        .bind(params.state)
        .bind(workspace_id)
        .fetch_optional(&self.pool)
        .await?;
        // No row: there is no such graph in this workspace.
        match saved {
            Some(graph) => Ok(graph),
            None => Err(DataError::NotFound),
        }
    }

    async fn delete_graph(
        &self,
        params: DeleteGraphParams,
        workspace_id: i32,
    ) -> Result<(), String> {
        sqlx::query(
            r#"
            DELETE FROM graphs g
            USING regions r, region_sets rs, tracks t
            WHERE g.graph_id = $1 AND r.region_id = g.region_id
              AND rs.region_set_id = r.region_set_id AND t.track_id = rs.track_id
              AND t.workspace_id = $2
            "#,
        )
        .bind(params.graph_id)
        .bind(workspace_id)
        .execute(&self.pool)
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
    }

    async fn get_graph(&self, graph_id: &GraphId, workspace_id: i32) -> Result<DbGraph, String> {
        sqlx::query_as::<_, DbGraph>(
            r#"
            SELECT g.graph_id, g.region_id, g.name, g.graph_state, g.version, g.created_at, g.updated_at
            FROM graphs g
            JOIN regions r ON r.region_id = g.region_id
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE g.graph_id = $1 AND t.workspace_id = $2
            "#,
        )
        .bind(graph_id)
        .bind(workspace_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }

    async fn get_graph_for_region(
        &self,
        region_id: &RegionId,
        workspace_id: i32,
    ) -> Result<Option<DbGraph>, String> {
        sqlx::query_as::<_, DbGraph>(
            r#"
            SELECT g.graph_id, g.region_id, g.name, g.graph_state, g.version, g.created_at, g.updated_at
            FROM graphs g
            JOIN regions r ON r.region_id = g.region_id
            JOIN region_sets rs ON rs.region_set_id = r.region_set_id
            JOIN tracks t ON t.track_id = rs.track_id
            WHERE g.region_id = $1 AND t.workspace_id = $2
            "#,
        )
        .bind(region_id)
        .bind(workspace_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| e.to_string())
    }
}
