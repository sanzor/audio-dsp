//! The API's service graph and route tree, shared by `main.rs` and the
//! integration tests so both run the same routes behind the same middleware.
//! `main.rs` adds only what can't live in a `ServiceConfig`: the
//! `HttpServer`, CORS and request tracing (neither carries auth).

pub mod app_deps;
pub mod app_settings;
pub mod routes;

pub use app_deps::AppDeps;
pub use app_settings::AppSettings;
pub use routes::configure;
