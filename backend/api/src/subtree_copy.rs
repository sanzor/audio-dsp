//! Copies of rows with everything below them (decision 0013), shared by the
//! region, region set and track copies.
//!
//! Nothing here checks the workspace: the caller does, for the source and the
//! destination, and passes the transaction the whole copy commits in.

use domain::db::{
    db_region::{DbRegion, RegionId},
    db_region_set::{DbRegionSet, RegionSetId},
    db_track::TrackId,
};
use sqlx::PgConnection;

pub struct RegionCopy<'a> {
    pub source_region_id: RegionId,
    pub destination_region_set_id: RegionSetId,
    /// `None` keeps the source's name.
    pub name: Option<&'a str>,
}

pub struct RegionSetCopy<'a> {
    pub source_region_set_id: RegionSetId,
    pub destination_track_id: TrackId,
    /// `None` keeps the source's name.
    pub name: Option<&'a str>,
}

/// The region and its graph, which starts again at version 1.
pub async fn copy_region_tree(
    connection: &mut PgConnection,
    copy: RegionCopy<'_>,
) -> sqlx::Result<DbRegion> {
    let region = sqlx::query_as::<_, DbRegion>(
        r#"
        INSERT INTO regions (region_set_id, name, start_time_seconds, end_time_seconds)
        SELECT $2, COALESCE($3, name), start_time_seconds, end_time_seconds
        FROM regions
        WHERE region_id = $1
        RETURNING region_id, region_set_id, name, start_time_seconds, end_time_seconds, created_at
        "#,
    )
    .bind(copy.source_region_id)
    .bind(copy.destination_region_set_id)
    .bind(copy.name)
    .fetch_one(&mut *connection)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO graphs (region_id, name, graph_state, version, updated_at)
        SELECT $2, name, graph_state, 1, now()
        FROM graphs
        WHERE region_id = $1
        "#,
    )
    .bind(copy.source_region_id)
    .bind(region.region_id)
    .execute(&mut *connection)
    .await?;

    Ok(region)
}

pub async fn copy_region_set_tree(
    connection: &mut PgConnection,
    copy: RegionSetCopy<'_>,
) -> sqlx::Result<DbRegionSet> {
    let set = sqlx::query_as::<_, DbRegionSet>(
        r#"
        INSERT INTO region_sets (track_id, name, track_length_seconds)
        SELECT $2, COALESCE($3, name), track_length_seconds
        FROM region_sets
        WHERE region_set_id = $1
        RETURNING region_set_id, track_id, name, track_length_seconds, created_at
        "#,
    )
    .bind(copy.source_region_set_id)
    .bind(copy.destination_track_id)
    .bind(copy.name)
    .fetch_one(&mut *connection)
    .await?;

    let region_ids: Vec<RegionId> = sqlx::query_scalar(
        "SELECT region_id FROM regions WHERE region_set_id = $1
         ORDER BY start_time_seconds, region_id",
    )
    .bind(copy.source_region_set_id)
    .fetch_all(&mut *connection)
    .await?;

    for source_region_id in region_ids {
        copy_region_tree(
            connection,
            RegionCopy {
                source_region_id,
                destination_region_set_id: set.region_set_id,
                name: None,
            },
        )
        .await?;
    }

    Ok(set)
}
