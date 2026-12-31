use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::transform_selector_dto::TransformSelectorDto;

/// The transforms a resolve or binaries call asks for.
#[derive(Debug, Deserialize, Serialize, ToSchema)]
pub struct TransformSelectionRequest {
    pub transforms: Vec<TransformSelectorDto>,
}
