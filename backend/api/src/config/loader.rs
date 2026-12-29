use std::fmt;

use crate::config::app_config::AppConfig;
use crate::config::transforms_config_validation::{
    validate_transforms_config, TransformsConfigError,
};

/// The `TRANSFORM_*` env vars the API read before the `transforms` config
/// section existed, and the `APP__TRANSFORMS__*` var that replaces each. A
/// leftover one is a startup error, not silently ignored: a stale
/// `TRANSFORM_COMPILE_UID` would otherwise drop the compile-user isolation.
const LEGACY_TRANSFORM_ENV_VARS: &[(&str, &str)] = &[
    ("TRANSFORM_SDK_PATH", "APP__TRANSFORMS__BUILD__SDK_PATH"),
    (
        "TRANSFORM_BUILD_WORKDIR",
        "APP__TRANSFORMS__BUILD__BUILD_WORKDIR",
    ),
    (
        "TRANSFORM_CARGO_TARGET_DIR",
        "APP__TRANSFORMS__BUILD__CARGO_TARGET_DIR",
    ),
    ("TRANSFORM_CARGO_HOME", "APP__TRANSFORMS__BUILD__CARGO_HOME"),
    (
        "TRANSFORM_COMPILE_TIMEOUT_SECS",
        "APP__TRANSFORMS__LIMITS__COMPILE_TIMEOUT_SECS",
    ),
    (
        "TRANSFORM_MAX_CONCURRENT_COMPILES",
        "APP__TRANSFORMS__LIMITS__MAX_CONCURRENT_COMPILES",
    ),
    (
        "TRANSFORM_MAX_WASM_BYTES",
        "APP__TRANSFORMS__LIMITS__MAX_WASM_BYTES",
    ),
    (
        "TRANSFORM_METADATA_FUEL_LIMIT",
        "APP__TRANSFORMS__LIMITS__METADATA_FUEL_LIMIT",
    ),
    (
        "TRANSFORM_COMPILE_UID",
        "APP__TRANSFORMS__COMPILE_USER__UID",
    ),
    (
        "TRANSFORM_COMPILE_GID",
        "APP__TRANSFORMS__COMPILE_USER__GID",
    ),
];

#[derive(Debug)]
pub enum ConfigLoadError {
    /// A settings file is missing or malformed, or a value has the wrong type.
    Source(config::ConfigError),
    /// Pre-`transforms`-section env vars are set: `(old, replacement)`.
    LegacyEnvVars(Vec<(&'static str, &'static str)>),
    Transforms(TransformsConfigError),
}

impl fmt::Display for ConfigLoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Source(e) => write!(f, "{e}"),
            Self::LegacyEnvVars(vars) => {
                let renames: Vec<String> = vars
                    .iter()
                    .map(|(old, new)| format!("{old} -> {new}"))
                    .collect();
                write!(
                    f,
                    "these env vars are no longer read; rename them: {}",
                    renames.join(", ")
                )
            }
            Self::Transforms(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for ConfigLoadError {}

impl From<config::ConfigError> for ConfigLoadError {
    fn from(e: config::ConfigError) -> Self {
        Self::Source(e)
    }
}

/// Everything loading reads from outside the settings files, so a test can
/// supply it instead of mutating the process environment.
pub struct ConfigInputs {
    /// Directory holding `config/<env_name>/settings.json`.
    pub base_path: String,
    pub env_name: String,
    pub env: config::Map<String, String>,
}

impl ConfigInputs {
    /// `APP_ENV` (default `dev`), `APP_CONFIG_PATH` (else
    /// `CARGO_MANIFEST_DIR`, else `.`) and the whole process environment.
    pub fn from_process_env() -> Self {
        Self {
            base_path: std::env::var("APP_CONFIG_PATH")
                .or_else(|_| std::env::var("CARGO_MANIFEST_DIR"))
                .unwrap_or_else(|_| ".".into()),
            env_name: std::env::var("APP_ENV").unwrap_or_else(|_| "dev".to_string()),
            env: std::env::vars().collect(),
        }
    }
}

pub fn load_app_config() -> Result<AppConfig, ConfigLoadError> {
    load_app_config_from(ConfigInputs::from_process_env())
}

pub fn load_app_config_from(inputs: ConfigInputs) -> Result<AppConfig, ConfigLoadError> {
    let ConfigInputs {
        base_path,
        env_name,
        env,
    } = inputs;
    tracing::info!("Loading config from base path: {base_path}, env: {env_name}");

    let legacy: Vec<(&'static str, &'static str)> = LEGACY_TRANSFORM_ENV_VARS
        .iter()
        .filter(|(old, _)| env.contains_key(*old))
        .copied()
        .collect();
    if !legacy.is_empty() {
        return Err(ConfigLoadError::LegacyEnvVars(legacy));
    }

    // Plain, comma-separated list, consistent with how FRONTEND_REDIRECT/
    // DATABASE_URL are surfaced via Helm — avoids baking a domain into the
    // image just to change which origins are allowed.
    let cors_allowed_origins: Option<Vec<String>> = env.get("CORS_ALLOWED_ORIGINS").map(|raw| {
        raw.split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
            .collect()
    });
    // compose/Helm set the plain `DATABASE_URL` var (not `APP__DATABASE__URL`),
    // so accept it directly as an override of `database.url`.
    let database_url = env.get("DATABASE_URL").cloned();

    let app_config: AppConfig = config::Config::builder()
        .add_source(
            config::File::with_name(&format!("{base_path}/config/{env_name}/settings"))
                .required(true),
        )
        .add_source(config::File::with_name(&format!("{base_path}/config/local")).required(false))
        .add_source(
            config::Environment::with_prefix("APP")
                .separator("__")
                .source(Some(env)),
        )
        .set_override_option("database.url", database_url)?
        .set_override_option("cors_allowed_origins", cors_allowed_origins)?
        .build()?
        .try_deserialize()?;

    validate_transforms_config(&app_config.transforms).map_err(ConfigLoadError::Transforms)?;
    Ok(app_config)
}

#[cfg(test)]
#[path = "loader_tests.rs"]
mod loader_tests;
