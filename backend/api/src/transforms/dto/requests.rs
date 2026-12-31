use domain::db::db_transform::{TransformId, TransformVersionNumber};
use serde::Deserialize;
use utoipa::IntoParams;

#[derive(Deserialize, IntoParams)]
pub struct TransformIdPath {
    pub transform_id: TransformId,
}

#[derive(Deserialize, IntoParams)]
pub struct TransformVersionQuery {
    /// Omit for the latest published version.
    pub version: Option<TransformVersionNumber>,
}

#[derive(Deserialize, IntoParams)]
pub struct PaginationQuery {
    pub offset: Option<i64>,
    pub limit: Option<i64>,
}
