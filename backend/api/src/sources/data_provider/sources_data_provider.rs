use domain::{
    db::db_source::{DbSource, DbSourceMeta, SourceId},
    domain_user::UserId,
    sources::source_info::SourceInfo,
    update_source_info_params::UpdateSourceInfoParams,
};

#[async_trait::async_trait]
pub trait SourcesDataProvider: Send + Sync {
    async fn get_source(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<DbSource, String>;
    async fn get_all_source_metas(
        &self,
        owner_user_id: UserId,
    ) -> Result<Vec<DbSourceMeta>, String>;
    async fn delete_source(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
    ) -> Result<(), String>;
    async fn insert_source(
        &self,
        source_info: SourceInfo,
        owner_user_id: UserId,
    ) -> Result<DbSource, String>;
    async fn update_source_info(
        &self,
        source_id: &SourceId,
        owner_user_id: UserId,
        params: UpdateSourceInfoParams,
    ) -> Result<DbSource, String>;
}
