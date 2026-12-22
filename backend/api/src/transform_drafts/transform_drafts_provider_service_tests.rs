use std::collections::HashMap;

use domain::db::db_transform::TransformId;

use crate::transform_drafts::transform_drafts_provider_service::{
    unpublished_leaves_message, validate_draft_name,
};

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
