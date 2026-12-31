use std::sync::Arc;

use crate::domain::service_error::ServiceError;
use domain::db::{
    db_transform::{DbTransform, TransformId, TransformVersionNumber},
    WorkspaceId,
};
use domain::domain_user::UserId;
use domain::transforms::TransformSelector;

use super::{
    data_provider::transforms_data_provider::TransformsDataProvider,
    transforms_provider::TransformsProvider,
};

pub struct TransformsProviderService {
    data: Arc<dyn TransformsDataProvider>,
}

impl TransformsProviderService {
    pub fn new(data: Arc<dyn TransformsDataProvider>) -> Self {
        Self { data }
    }
}

#[async_trait::async_trait]
impl TransformsProvider for TransformsProviderService {
    async fn list_transform_summaries(
        &self,
        offset: i64,
        limit: i64,
    ) -> Result<(Vec<DbTransform>, i64), ServiceError> {
        self.data
            .list_transform_summaries(offset, limit)
            .await
            .map_err(ServiceError::from)
    }

    async fn get_transforms_for_workspace_and_user(
        &self,
        user_id: UserId,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<DbTransform>, ServiceError> {
        self.data
            .get_transforms_for_workspace_and_user(user_id, workspace_id)
            .await
            .map_err(ServiceError::from)
    }

    async fn get_published_transforms_for_workspace_and_user(
        &self,
        user_id: UserId,
        workspace_id: WorkspaceId,
    ) -> Result<Vec<DbTransform>, ServiceError> {
        self.data
            .get_published_transforms_for_workspace_and_user(user_id, workspace_id)
            .await
            .map_err(ServiceError::from)
    }

    async fn get_transform(
        &self,
        id: TransformId,
        version: Option<TransformVersionNumber>,
    ) -> Result<DbTransform, ServiceError> {
        let selector = TransformSelector { id, version };
        match self.get_transforms(&[selector]).await?.pop() {
            Some(transform) => Ok(transform),
            None => Err(ServiceError::NotFound),
        }
    }

    async fn get_transforms(
        &self,
        selectors: &[TransformSelector],
    ) -> Result<Vec<DbTransform>, ServiceError> {
        let transforms = self.data.get_transforms(selectors).await?;
        // A published transform always has its latest version, so for a
        // selector without one any row of that id is enough.
        let all_found = selectors.iter().all(|s| {
            transforms
                .iter()
                .any(|t| t.transform_id == s.id && (s.version.is_none() || t.version == s.version))
        });
        if all_found {
            Ok(transforms)
        } else {
            Err(ServiceError::NotFound)
        }
    }

    async fn get_transform_owner(&self, id: TransformId) -> Result<UserId, ServiceError> {
        self.data
            .get_transform_owner(id)
            .await
            .map_err(ServiceError::from)
    }

    async fn can_use_transform(
        &self,
        user_id: UserId,
        id: TransformId,
    ) -> Result<bool, ServiceError> {
        self.data
            .can_use_transform(user_id, id)
            .await
            .map_err(ServiceError::from)
    }

    async fn list_accessible_transform_ids(
        &self,
        user_id: UserId,
    ) -> Result<Vec<TransformId>, ServiceError> {
        self.data
            .list_accessible_transform_ids(user_id)
            .await
            .map_err(ServiceError::from)
    }

    async fn delete_transform(&self, id: TransformId) -> Result<(), ServiceError> {
        self.data
            .delete_transform(id)
            .await
            .map_err(ServiceError::from)
    }
}
