//! Shared setup for the DB tests. Requests go through the API's real route
//! tree (`api::app::configure`, the one `main.rs` mounts) with real JWT
//! tokens, so a test also proves which middleware guards a route. Data is
//! seeded through SQL or providers, never through other endpoints.

#[path = "support/app.rs"]
mod app;
#[path = "support/requests.rs"]
mod requests;
#[path = "support/seed.rs"]
mod seed;

pub use app::{bearer, call, call_with_body, ensure_jwt_secret, test_app};
pub use requests::{
    publish_composite_req, publish_req, save_composite_req, validate_graph_req, validate_req,
};
pub use seed::{
    graph_using, insert_user, insert_users, member, revoke_everyone_grant, saved_composite_draft,
    saved_primitive_draft, saved_primitive_draft_for, saved_primitive_draft_named, workspace,
    OTHER, OWNER,
};
