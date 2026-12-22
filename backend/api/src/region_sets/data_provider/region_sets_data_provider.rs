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

#[async_trait::async_trait]
pub trait RegionSetsDataProvider: Send + Sync {
    async fn get_track(&self, track_id: &TrackId, workspace_id: i32) -> Result<DbTrack, String>;
    async fn create_region_set(&self, params: CreateRegionSetParams)
        -> Result<DbRegionSet, String>;
    async fn get_region_set(
        &self,
        set_id: &RegionSetId,
        workspace_id: i32,
    ) -> Result<DbRegionSet, String>;
    async fn get_region_sets_for_track(
        &self,
        track_id: &TrackId,
        workspace_id: i32,
    ) -> Result<Vec<DbRegionSet>, String>;
    async fn get_region_sets(&self, workspace_id: i32) -> Result<Vec<DbRegionSet>, String>;
    async fn edit_region_set(
        &self,
        params: EditRegionSetParams,
        workspace_id: i32,
    ) -> Result<DbRegionSet, String>;
    async fn delete_region_set(
        &self,
        set_id: &RegionSetId,
        workspace_id: i32,
    ) -> Result<(), String>;
    async fn copy_region_set(
        &self,
        params: CopyRegionSetParams,
        workspace_id: i32,
    ) -> Result<DbRegionSet, String>;
    async fn get_regions_for_region_set(
        &self,
        set_id: &RegionSetId,
        workspace_id: i32,
    ) -> Result<Vec<DbRegion>, String>;
}
