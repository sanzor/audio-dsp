use domain::{
    db::{
        db_transform::{DbTransform, TransformId, TransformVersionNumber},
        WorkspaceId,
    },
    domain_user::UserId,
    transforms::TransformSelector,
};

use crate::domain::service_error::ServiceError;

#[async_trait::async_trait]
pub trait TransformsProvider: Send + Sync {
    async fn list_transform_summaries(
        &self,
        offset: i64,
        limit: i64,
    ) -> Result<(Vec<DbTransform>, i64), ServiceError>;
    /// The Creator's list: every transform the caller may use — see `TransformsDataProvider::get_transforms_for_workspace_and_user`.
    async fn get_transforms_for_workspace_and_user(
        &self,
        user_id: UserId,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<DbTransform>, ServiceError>;
    /// "The store" — published-only catalog for one workspace. See
    /// `TransformsDataProvider::get_published_transforms_for_workspace_and_user`.
    async fn get_published_transforms_for_workspace_and_user(
        &self,
        user_id: UserId,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<DbTransform>, ServiceError>;
    /// The published transform at `version`, or the latest. `NotFound` for
    /// an unknown version or a never-published transform.
    async fn get_transform(
        &self,
        id: TransformId,
        version: Option<TransformVersionNumber>,
    ) -> Result<DbTransform, ServiceError>;
    /// One entry per distinct id and version selected. `NotFound` if any
    /// selector matches nothing.
    async fn get_transforms(
        &self,
        selectors: &[TransformSelector],
    ) -> Result<Vec<DbTransform>, ServiceError>;
    /// Cheap point-lookup for ownership checks.
    async fn get_transform_owner(&self, id: TransformId) -> Result<UserId, ServiceError>;
    /// Decision 0014's `can_use`; `false` if the transform doesn't exist.
    async fn can_use_transform(
        &self,
        user_id: UserId,
        id: TransformId,
    ) -> Result<bool, ServiceError>;
    /// All transform ids the user may read — see `TransformsDataProvider`'s
    /// doc comment on the same method.
    async fn list_accessible_transform_ids(
        &self,
        user_id: UserId,
    ) -> Result<Vec<TransformId>, ServiceError>;

    async fn delete_transform(&self, id: TransformId) -> Result<(), ServiceError>;
}
