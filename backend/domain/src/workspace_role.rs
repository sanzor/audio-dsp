use serde::{Deserialize, Serialize};
use std::fmt;
use utoipa::ToSchema;

use crate::workspace_permission::WorkspacePermission;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, sqlx::Type, ToSchema)]
#[sqlx(type_name = "text", rename_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceRole {
    /// Global admin — never stored in DB, injected by the JWT middleware.
    SuperAdmin,
    Owner,
    Editor,
    Viewer,
}

impl WorkspaceRole {
    /// The permissions this role grants. The only place roles are
    /// interpreted; handlers check `permissions().contains(..)`.
    pub fn permissions(&self) -> &'static [WorkspacePermission] {
        use WorkspacePermission::{DeleteWorkspace, EditContent, ManageMembers, View};
        match self {
            WorkspaceRole::SuperAdmin | WorkspaceRole::Owner => {
                &[View, EditContent, ManageMembers, DeleteWorkspace]
            }
            WorkspaceRole::Editor => &[View, EditContent],
            WorkspaceRole::Viewer => &[View],
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "owner" => Some(WorkspaceRole::Owner),
            "editor" => Some(WorkspaceRole::Editor),
            "viewer" => Some(WorkspaceRole::Viewer),
            _ => None,
        }
    }
}

impl fmt::Display for WorkspaceRole {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WorkspaceRole::SuperAdmin => write!(f, "superadmin"),
            WorkspaceRole::Owner => write!(f, "owner"),
            WorkspaceRole::Editor => write!(f, "editor"),
            WorkspaceRole::Viewer => write!(f, "viewer"),
        }
    }
}

#[cfg(test)]
#[path = "workspace_role_tests.rs"]
mod workspace_role_tests;
