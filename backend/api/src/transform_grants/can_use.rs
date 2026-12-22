//! The single "may this user use this transform" rule (decision 0014):
//! the owner, or any grant -- `everyone`, the user, or a workspace the user
//! is a member of. Super admins are let through by the callers (they hold
//! the JWT), not here.
//!
//! Every query that reads transforms or drafts for a user splices this in,
//! so there is exactly one definition of access. A grant means "may use",
//! never "may edit" -- mutations stay owner-only.

/// SQL boolean expression: may user `user_param` use the transform whose
/// `transform_id` column is `transform_id_expr` and whose owner column is
/// `owner_expr`? Both expressions are spliced verbatim, so pass column
/// references only (e.g. `"t.transform_id"`, `"$1"`), never user input.
pub fn can_use_sql(transform_id_expr: &str, owner_expr: &str, user_param: &str) -> String {
    format!(
        r#"({owner_expr} = {user_param}
           OR EXISTS (
                SELECT 1 FROM transform_grants g
                WHERE g.transform_id = {transform_id_expr}
                  AND (
                        g.grantee_kind = 'everyone'
                     OR g.grantee_user_id = {user_param}
                     OR g.grantee_workspace_id IN (
                            SELECT wm.workspace_id FROM workspace_members wm
                            WHERE wm.user_id = {user_param}
                        )
                  )
           ))"#
    )
}

/// `can_use_sql` for a `transform` row aliased `t`.
pub fn can_use_transform_sql(user_param: &str) -> String {
    can_use_sql("t.transform_id", "t.owner_user_id", user_param)
}
