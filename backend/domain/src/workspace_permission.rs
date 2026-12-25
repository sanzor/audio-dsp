/// What a request may do inside one workspace. Handlers check a permission,
/// never a role: a role is only a named bag of these (see
/// `WorkspaceRole::permissions`), so adding a role or changing what one
/// grants never touches a handler. Decision 0013.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkspacePermission {
    /// Read the workspace and everything in it (tracks, regions, region
    /// sets, graphs, sources, playback state).
    View,
    /// Create, change, copy and delete content: tracks, regions, region
    /// sets, graphs, sources, playback state.
    EditContent,
    /// Invite members, remove them, and change their roles.
    ManageMembers,
    /// Delete the workspace itself.
    DeleteWorkspace,
}
