use domain::{
    db::{
        db_transform::{DbTransform, TransformId},
        db_transform_draft::{DbTransformDraft, TransformDraftId},
    },
    domain_user::UserId,
};

use crate::domain::data_error::DataError;

/// Compile-derived data that Save persists as one primitive-draft snapshot.
/// Produced by compiling `source_code` synchronously on the Save hot path —
/// there is no separate ticket/resource step.
pub struct CompiledPrimitiveDraft {
    pub wasm_bytecode: Vec<u8>,
    pub name: String,
    pub description: Option<String>,
    pub metadata: String,
}

#[async_trait::async_trait]
pub trait TransformDraftsDataProvider: Send + Sync {
    /// Creates a transform and its (bucket 2) draft row together, so the
    /// draft row is always present — save/publish never have to
    /// special-case "no row yet". `kind` is "primitive" | "composite",
    /// validated by the caller.
    async fn insert_transform_draft(
        &self,
        name: String,
        description: Option<String>,
        icon: Option<String>,
        kind: String,
        owner_user_id: UserId,
    ) -> Result<DbTransformDraft, DataError>;
    async fn get_transform_draft(
        &self,
        id: TransformDraftId,
    ) -> Result<DbTransformDraft, DataError>;
    async fn get_transform_drafts(
        &self,
        ids: &[TransformDraftId],
    ) -> Result<Vec<DbTransformDraft>, DataError>;
    /// Cheap point-lookup for ownership checks — owner_user_id lives on the
    /// `transform` row, which a draft shares 1:1 with (see `TransformDraftId`'s
    /// doc comment), so this is its own query rather than a call into
    /// `TransformsDataProvider`.
    async fn get_transform_owner(&self, id: TransformDraftId) -> Result<UserId, DataError>;
    /// Only allowed when the transform has never been published — same
    /// guard, same cascade as `TransformsDataProvider::delete_transform`,
    /// which this deliberately does not call through to: this data provider
    /// owns the full lifecycle of the row a draft shares with its transform,
    /// with no runtime dependency on the published-transform slice.
    async fn delete_transform_draft(&self, id: TransformDraftId) -> Result<(), DataError>;
    /// Read-only lookup of already-published transforms, by their
    /// `TransformId` — a composite draft's wiring graph can reference them
    /// as leaves, and validating (or publishing) that graph needs their
    /// kind/ports. Silently omits any id that doesn't exist or was never
    /// published — see `TransformDraftsProviderService::fetch_leaf_defs`.
    /// Only transforms `user` may use (decision 0014's `can_use`); others
    /// are omitted like unpublished ones.
    async fn get_published_transforms(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<Vec<DbTransform>, DataError>;

    /// The primitive drafts among `ids` that `user` may use (decision
    /// 0014's `can_use`: own drafts or drafts granted to them, e.g. to
    /// everyone) and that have a saved successful build (`wasm_bytecode` and
    /// `metadata` present) — the drafts a composite draft may use as leaves
    /// before they are published. Unusable drafts, composites, and drafts
    /// without a build are silently omitted.
    async fn get_usable_primitive_drafts_with_binary(
        &self,
        user: UserId,
        ids: &[TransformId],
    ) -> Result<Vec<DbTransformDraft>, DataError>;

    /// Decision 0014's `can_use` for a draft; `false` if it doesn't exist.
    async fn can_use_transform_draft(
        &self,
        user: UserId,
        id: TransformDraftId,
    ) -> Result<bool, DataError>;

    /// Bucket 2 — "save", primitive only. `source_code` must have already
    /// compiled successfully (the caller compiles before calling this); the
    /// resulting artifact is saved atomically with its source snapshot.
    /// `name`/`description` are the caller-supplied optional overrides from
    /// `SavePrimitiveParams` (see
    /// `agents/decisions/0012-draft-name-description-editable.md`) — `None`
    /// leaves the existing row value untouched; `Some(x)` sets it, taking
    /// priority over both the existing value and `compiled`'s
    /// introspected-from-source name/description (only ever a last-resort
    /// seed for a row that somehow has none yet).
    async fn save_primitive_draft(
        &self,
        id: TransformDraftId,
        source_code: String,
        compiled: CompiledPrimitiveDraft,
        name: Option<String>,
        description: Option<String>,
    ) -> Result<DbTransformDraft, DataError>;
    /// Bucket 2 — "save", composite only. `graph_json` (the wiring graph)
    /// overwrites `transform_draft.metadata` wholesale — a composite draft
    /// has no other bucket-2 state to preserve alongside it. `name`/
    /// `description` are optional overrides, same semantics as
    /// `save_primitive_draft`'s (no compiled-metadata fallback here, since a
    /// composite draft has no compile step).
    async fn save_composite_draft(
        &self,
        id: TransformDraftId,
        graph_json: String,
        name: Option<String>,
        description: Option<String>,
    ) -> Result<DbTransformDraft, DataError>;

    /// Atomically replaces the live transform's source/binary/metadata with
    /// what's currently saved (bucket 2), publishing it as bucket 3. One
    /// transaction so a transform's definition and its binary can never
    /// observably drift from each other.
    async fn publish_compiled_transform(
        &self,
        id: TransformDraftId,
        wasm_bytecode: Vec<u8>,
        source_code: String,
        name: String,
        description: Option<String>,
        metadata: String,
    ) -> Result<DbTransform, DataError>;

    /// Composite's publish — no binary, no source_code, just the derived
    /// `metadata` envelope (ports + graph). `source_code`/`wasm_bytecode`
    /// stay whatever they already were (`NULL`, for a composite, forever).
    async fn publish_composite_transform(
        &self,
        id: TransformDraftId,
        name: String,
        description: Option<String>,
        metadata: String,
    ) -> Result<DbTransform, DataError>;
}
