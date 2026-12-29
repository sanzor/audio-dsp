//! Application configuration: `config/<APP_ENV>/settings.json`, then the
//! optional `config/local`, then `APP__*` env vars (`__` separates nesting
//! levels, e.g. `APP__TRANSFORMS__LIMITS__COMPILE_TIMEOUT_SECS`), plus the
//! plain `DATABASE_URL` / `CORS_ALLOWED_ORIGINS` overrides. Everything is
//! validated at load, so a bad value stops startup with a readable message.

mod app_config;
mod loader;
mod transforms_config;
mod transforms_config_validation;

pub use app_config::{AppConfig, DatabaseConfig};
pub use loader::{load_app_config, load_app_config_from, ConfigInputs, ConfigLoadError};
pub use transforms_config::{
    CompileUserConfig, TransformBuildConfig, TransformLimitsConfig, TransformsConfig,
};
pub use transforms_config_validation::{
    validate_transforms_config, TransformsConfigError, TransformsConfigProblem,
};
