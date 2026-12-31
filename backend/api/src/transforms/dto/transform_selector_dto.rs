use domain::db::db_transform::{TransformId, TransformVersionNumber};
use domain::transforms::TransformSelector;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, ToSchema)]
pub struct TransformSelectorDto {
    pub id: TransformId,
    /// Omit for the latest published version.
    pub version: Option<TransformVersionNumber>,
}

impl From<TransformSelectorDto> for TransformSelector {
    fn from(value: TransformSelectorDto) -> Self {
        Self {
            id: value.id,
            version: value.version,
        }
    }
}
