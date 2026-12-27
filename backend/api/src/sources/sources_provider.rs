use domain::{
    db::db_source::SourceId,
    domain_user::UserId,
    sources::{raw_source::RawSource, source_bundle::SourceBundle, source_meta::SourceMeta},
    update_source_info_params::UpdateSourceInfoParams,
};

#[async_trait::async_trait]
pub trait SourcesProvider: Send + Sync {
    async fn get_source_meta(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<SourceMeta, String>;
    async fn get_source(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<SourceBundle, String>;
    async fn get_all_source_metas(&self, owner_user_id: UserId) -> Result<Vec<SourceMeta>, String>;
    async fn insert_source(
        &self,
        source: RawSource,
        owner_user_id: UserId,
    ) -> Result<SourceBundle, String>;
    async fn delete_source(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<(), String>;
    async fn update_source_info(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
        params: UpdateSourceInfoParams,
    ) -> Result<SourceMeta, String>;
}
