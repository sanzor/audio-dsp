use crate::db::db_transform::{TransformId, TransformVersionNumber};

/// Which published transform is wanted (decision 0021).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TransformSelector {
    pub id: TransformId,
    /// `None` means the latest version.
    pub version: Option<TransformVersionNumber>,
}
