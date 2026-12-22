use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::{
    domain::service_error::ServiceError,
    transform_drafts::dto::requests::{
        PublishDraftParams, SaveCompositeParams, SaveDraftParams, SavePrimitiveParams,
    },
};

/// Shared by `save_primitive_draft`/`save_composite_draft` (and
/// unit-tested in isolation, since this module has no DB-backed test
/// harness) — a draft's name may never be blank when the caller supplies
/// one on Save (see `agents/decisions/0012-draft-name-description-editable.md`),
/// mirroring `CreateTransformParams.name`'s required-non-blank expectation
/// at creation time. Only called when `name.is_some()` — `None` means the
/// caller isn't touching the name, not that it should be validated/cleared.
fn validate_draft_name(name: &str) -> Result<(), ServiceError> {
    if name.trim().is_empty() {
        return Err(ServiceError::Validation(
            "name must not be empty".to_string(),
        ));
    }
    Ok(())
}
use domain::db::{
    db_transform::{DbTransform, TransformId},
    db_transform_draft::{DbTransformDraft, TransformDraftId},
};
use domain::domain_user::UserId;

use super::{
    data_provider::transform_drafts_data_provider::TransformDraftsDataProvider,
    graph_validator::{
        graph_definition::GraphDefinition,
        transform_info::TransformInfo,
        validator::{Validator, ValidatorInput},
    },
    processor::{
        processor::Processor,
        transform_metadata::{PortMetadataJson, TransformMetadataJson},
    },
    transform_drafts_provider::TransformDraftsProvider,
};

/// Guards the kind-specific save/publish endpoints against being called on
/// the wrong kind of draft (e.g. `save_primitive_draft` on a composite) —
/// a client bug that should surface as a clear 400, not a confusing
/// downstream failure (a composite draft has no `wasm_bytecode` to publish;
/// a primitive draft has no graph to validate).
fn require_kind(draft: &DbTransformDraft, expected: &str) -> Result<(), ServiceError> {
    if draft.kind != expected {
        return Err(ServiceError::Validation(format!(
            "transform {} is a '{}', not a '{expected}'",
            draft.transform_id, draft.kind
        )));
    }
    Ok(())
}

pub struct TransformDraftsProviderService {
    data: Arc<dyn TransformDraftsDataProvider>,
    processor: Processor,
}

impl TransformDraftsProviderService {
    pub fn new(data: Arc<dyn TransformDraftsDataProvider>, processor: Processor) -> Self {
        Self { data, processor }
    }

    /// Published state only, restricted to leaves `user` may use (decision
    /// 0014) — what publish validates against.
    async fn fetch_leaf_defs(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<HashMap<TransformId, TransformInfo>, ServiceError> {
        if ids.is_empty() {
            return Ok(HashMap::new());
        }

        // `get_published_transforms` never errors NotFound if an id is
        // missing — a referenced transform not existing (or never
        // published) is a normal, expected `Validator` failure case, not a
        // hard error here.
        let transforms = self
            .data
            .get_published_transforms(user, ids)
            .await
            .map_err(ServiceError::from)?;

        Ok(transforms
            .into_iter()
            .filter_map(|t| {
                leaf_info(t.kind, t.metadata.as_deref()?).map(|info| (t.transform_id, info))
            })
            .collect())
    }

    /// Published leaves, overridden by saved primitive drafts `user` may use
    /// (draft state wins — the Creator works with drafts, decision 0014) —
    /// what validate-graph checks against, so a composite can be tested
    /// before its leaves are published.
    async fn fetch_leaf_defs_with_usable_drafts(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<HashMap<TransformId, TransformInfo>, ServiceError> {
        let mut leaf_defs = self.fetch_leaf_defs(user, ids).await?;
        let drafts = self
            .data
            .get_usable_primitive_drafts_with_binary(user, ids)
            .await
            .map_err(ServiceError::from)?;
        for draft in drafts {
            if let Some(info) = draft
                .metadata
                .as_deref()
                .and_then(|m| leaf_info(draft.kind.clone(), m))
            {
                leaf_defs.insert(TransformId(draft.transform_id.0), info);
            }
        }
        Ok(leaf_defs)
    }

    /// Publish gate: every leaf must already be published. Fails with a
    /// message naming each unpublished leaf instead of the validator's
    /// generic unknown-leaf error.
    async fn require_leaves_published(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<(), ServiceError> {
        let published: HashSet<TransformId> = self
            .data
            .get_published_transforms(user, ids)
            .await
            .map_err(ServiceError::from)?
            .into_iter()
            .map(|t| t.transform_id)
            .collect();
        let missing: Vec<TransformId> = ids
            .iter()
            .copied()
            .filter(|id| !published.contains(id))
            .collect();
        if missing.is_empty() {
            return Ok(());
        }
        let draft_ids: Vec<TransformDraftId> =
            missing.iter().map(|id| TransformDraftId(id.0)).collect();
        let drafts = self
            .data
            .get_transform_drafts(&draft_ids)
            .await
            .map_err(ServiceError::from)?;
        let names: HashMap<TransformId, Option<String>> = drafts
            .into_iter()
            .map(|d| (TransformId(d.transform_id.0), d.name))
            .collect();
        Err(ServiceError::Validation(unpublished_leaves_message(
            &missing, &names,
        )))
    }
}

fn leaf_info(kind: String, metadata: &str) -> Option<TransformInfo> {
    let meta: TransformMetadataJson = serde_json::from_str(metadata).ok()?;
    Some(TransformInfo {
        kind,
        ports: meta.ports,
    })
}

/// `names` maps a leaf id to its draft name, if it has a draft row.
fn unpublished_leaves_message(
    missing: &[TransformId],
    names: &HashMap<TransformId, Option<String>>,
) -> String {
    let parts: Vec<String> = missing
        .iter()
        .map(|id| match names.get(id) {
            Some(Some(name)) => format!("leaf transform {} ({name}) is not published yet", id.0),
            _ => format!("leaf transform {} is not published yet", id.0),
        })
        .collect();
    parts.join("; ")
}

#[async_trait::async_trait]
impl TransformDraftsProvider for TransformDraftsProviderService {
    async fn get_transform_draft(
        &self,
        id: TransformDraftId,
    ) -> Result<DbTransformDraft, ServiceError> {
        self.data
            .get_transform_draft(id)
            .await
            .map_err(ServiceError::from)
    }

    async fn get_transform_drafts(
        &self,
        ids: &[TransformDraftId],
    ) -> Result<Vec<DbTransformDraft>, ServiceError> {
        let drafts = self.data.get_transform_drafts(ids).await?;
        let found: std::collections::HashSet<TransformDraftId> =
            drafts.iter().map(|d| d.transform_id).collect();
        let missing: Vec<TransformDraftId> = ids
            .iter()
            .copied()
            .filter(|id| !found.contains(id))
            .collect();
        if missing.is_empty() {
            Ok(drafts)
        } else {
            Err(ServiceError::NotFound)
        }
    }

    async fn can_use_transform_draft(
        &self,
        user: UserId,
        id: TransformDraftId,
    ) -> Result<bool, ServiceError> {
        self.data
            .can_use_transform_draft(user, id)
            .await
            .map_err(ServiceError::from)
    }

    async fn get_transform_draft_owner(
        &self,
        id: TransformDraftId,
    ) -> Result<UserId, ServiceError> {
        self.data
            .get_transform_owner(id)
            .await
            .map_err(ServiceError::from)
    }

    async fn create_transform_draft(
        &self,
        name: String,
        description: Option<String>,
        icon: Option<String>,
        kind: String,
        owner_user_id: UserId,
    ) -> Result<DbTransformDraft, ServiceError> {
        self.data
            .insert_transform_draft(name, description, icon, kind, owner_user_id)
            .await
            .map_err(ServiceError::from)
    }
    async fn save_draft(
        &self,
        id: TransformDraftId,
        save_params: SaveDraftParams,
    ) -> Result<DbTransformDraft, ServiceError> {
        match save_params {
            SaveDraftParams::Primitive(params) => self.save_primitive_draft(id, params).await,
            SaveDraftParams::Composite(params) => self.save_composite_draft(id, params).await,
        }
    }
    async fn publish(
        &self,
        id: TransformDraftId,
        params: PublishDraftParams,
    ) -> Result<DbTransform, ServiceError> {
        match params {
            PublishDraftParams::Primitive => self.publish_primitive(id).await,
            PublishDraftParams::Composite => self.publish_composite(id).await,
        }
    }

    async fn validate_source_code(&self, source_code: String) -> Result<(), ServiceError> {
        self.processor
            .check(&source_code)
            .await
            .map_err(ServiceError::Validation)
    }

    async fn validate_graph_draft(
        &self,
        id: TransformDraftId,
        graph_json: String,
    ) -> Result<Vec<PortMetadataJson>, ServiceError> {
        let referenced_ids = serde_json::from_str::<GraphDefinition>(&graph_json)
            .map(|g| g.referenced_transform_ids())
            .unwrap_or_default();
        let owner = self.data.get_transform_owner(id).await?;
        let leaf_defs = self
            .fetch_leaf_defs_with_usable_drafts(owner, &referenced_ids)
            .await?;

        Validator::new()
            .validate(ValidatorInput {
                metadata_json: graph_json,
                leaf_defs,
            })
            .map_err(ServiceError::Validation)
    }

    async fn delete_transform_draft(&self, id: TransformDraftId) -> Result<(), ServiceError> {
        self.data
            .delete_transform_draft(id)
            .await
            .map_err(ServiceError::from)
    }
}

impl TransformDraftsProviderService {
    /// Save always compiles `source_code` synchronously and rejects the
    /// whole save (nothing persisted) if it doesn't produce a valid
    /// transform — there is no source-only save path anymore.
    async fn save_primitive_draft(
        &self,
        id: TransformDraftId,
        params: SavePrimitiveParams,
    ) -> Result<DbTransformDraft, ServiceError> {
        require_kind(&self.data.get_transform_draft(id).await?, "primitive")?;
        if let Some(name) = &params.name {
            validate_draft_name(name)?;
        }
        let primitive_draft = self
            .processor
            .compile_primitive(&params.source_code)
            .await
            .map_err(ServiceError::Validation)?;
        self.data
            .save_primitive_draft(
                id,
                params.source_code,
                primitive_draft,
                params.name,
                params.description,
            )
            .await
            .map_err(ServiceError::from)
    }

    async fn save_composite_draft(
        &self,
        id: TransformDraftId,
        params: SaveCompositeParams,
    ) -> Result<DbTransformDraft, ServiceError> {
        require_kind(&self.data.get_transform_draft(id).await?, "composite")?;
        if let Some(name) = &params.name {
            validate_draft_name(name)?;
        }
        let graph_json = serde_json::to_string(&params.graph_definition).map_err(|e| {
            ServiceError::Validation(format!("graph_definition must be valid JSON: {e}"))
        })?;
        self.data
            .save_composite_draft(id, graph_json, params.name, params.description)
            .await
            .map_err(ServiceError::from)
    }

    async fn publish_composite(&self, id: TransformDraftId) -> Result<DbTransform, ServiceError> {
        let draft = self.data.get_transform_draft(id).await?;
        require_kind(&draft, "composite")?;

        let graph_json = match draft.metadata {
            Some(metadata) => metadata,
            None => {
                return Err(ServiceError::Validation(
                    "nothing has been saved yet".to_string(),
                ))
            }
        };

        let referenced_ids = serde_json::from_str::<GraphDefinition>(&graph_json)
            .map(|g| g.referenced_transform_ids())
            .unwrap_or_default();
        let owner = self.data.get_transform_owner(id).await?;
        self.require_leaves_published(owner, &referenced_ids)
            .await?;
        let leaf_defs = self.fetch_leaf_defs(owner, &referenced_ids).await?;
        let ports = Validator::new()
            .validate(ValidatorInput {
                metadata_json: graph_json.clone(),
                leaf_defs,
            })
            .map_err(ServiceError::Validation)?;

        let graph: GraphDefinition = serde_json::from_str(&graph_json).map_err(|e| {
            ServiceError::Internal(format!("graph validated but failed to re-parse: {e}"))
        })?;
        let metadata = TransformMetadataJson {
            name: draft.name.clone().unwrap_or_default(),
            description: draft.description.clone(),
            ports,
            params: Vec::new(),
            graph: Some(graph),
        };
        let metadata_json = serde_json::to_string(&metadata).map_err(|e| {
            ServiceError::Internal(format!("failed to serialize composite metadata: {e}"))
        })?;

        self.data
            .publish_composite_transform(
                id,
                draft.name.unwrap_or_default(),
                draft.description,
                metadata_json,
            )
            .await
            .map_err(ServiceError::from)
    }
    async fn publish_primitive(&self, id: TransformDraftId) -> Result<DbTransform, ServiceError> {
        let draft = self.data.get_transform_draft(id).await?;
        require_kind(&draft, "primitive")?;

        let wasm_bytecode = match draft.wasm_bytecode {
            Some(bytes) => bytes,
            None => {
                return Err(ServiceError::Validation(
                    "nothing has been saved with a successful build yet".to_string(),
                ))
            }
        };

        if draft.wasm_source_code.as_deref() != draft.source_code.as_deref() {
            return Err(ServiceError::Validation(
                "saved binary no longer corresponds to the saved source; recompile and re-attach before publishing".to_string(),
            ));
        }

        self.data
            .publish_compiled_transform(
                id,
                wasm_bytecode,
                draft.source_code.unwrap_or_default(),
                draft.name.unwrap_or_default(),
                draft.description,
                draft.metadata.unwrap_or_default(),
            )
            .await
            .map_err(ServiceError::from)
    }
}

// This module has no DB-backed test harness (no other test in
// `transform_drafts` exercises a data-provider-backed service method
// end-to-end — see `dto/requests_tests.rs` and the validator modules for
// the existing pure-logic-only convention), so `save_draft`'s optional
// name/description path is covered by its reuse of the existing
// `require_owner` authz guard (already used identically by `publish_draft`,
// also untested at that layer) and by the SQL itself; what's unit-testable
// here without a DB is the pure name-blank guard.
#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use domain::db::db_transform::TransformId;

    use super::{unpublished_leaves_message, validate_draft_name};

    #[test]
    fn unpublished_message_names_each_leaf() {
        let mut names = HashMap::new();
        names.insert(TransformId(42), Some("Gain".to_string()));
        let msg = unpublished_leaves_message(&[TransformId(42), TransformId(7)], &names);
        assert_eq!(
            msg,
            "leaf transform 42 (Gain) is not published yet; leaf transform 7 is not published yet"
        );
    }

    #[test]
    fn rejects_blank_name() {
        assert!(validate_draft_name("").is_err());
    }

    #[test]
    fn rejects_whitespace_only_name() {
        assert!(validate_draft_name("   ").is_err());
    }

    #[test]
    fn accepts_non_blank_name() {
        assert!(validate_draft_name("Gain").is_ok());
    }
}
