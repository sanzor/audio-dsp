use crate::workspace_permission::WorkspacePermission::{
    DeleteWorkspace, EditContent, ManageMembers, View,
};
use crate::workspace_role::WorkspaceRole;

#[test]
fn owner_and_super_admin_hold_every_permission() {
    for role in [WorkspaceRole::Owner, WorkspaceRole::SuperAdmin] {
        for p in [View, EditContent, ManageMembers, DeleteWorkspace] {
            assert!(role.permissions().contains(&p), "{role} should have {p:?}");
        }
    }
}

#[test]
fn editor_edits_content_but_does_not_administer() {
    let role = WorkspaceRole::Editor;
    assert!(role.permissions().contains(&View));
    assert!(role.permissions().contains(&EditContent));
    assert!(!role.permissions().contains(&ManageMembers));
    assert!(!role.permissions().contains(&DeleteWorkspace));
}

#[test]
fn viewer_only_views() {
    let role = WorkspaceRole::Viewer;
    assert!(role.permissions().contains(&View));
    assert!(!role.permissions().contains(&EditContent));
    assert!(!role.permissions().contains(&ManageMembers));
    assert!(!role.permissions().contains(&DeleteWorkspace));
}
