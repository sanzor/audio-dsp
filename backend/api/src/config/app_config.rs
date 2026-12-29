use serde::Deserialize;

use crate::app::app_settings::AppSettings;
use crate::config::transforms_config::TransformsConfig;

fn default_upload_limit_mb() -> usize {
    100
}

#[derive(Debug, Deserialize, Clone)]
pub struct DatabaseConfig {
    pub url: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct AppConfig {
    /// Request body limit, also the multipart upload limit for tracks and
    /// sources, in MiB.
    #[serde(default = "default_upload_limit_mb")]
    pub upload_limit_mb: usize,
    pub database: DatabaseConfig,
    /// Exact origins allowed to call the API cross-origin. Empty (the dev
    /// default) falls back to allowing any `localhost`/`127.0.0.1`/`0.0.0.0`
    /// origin. Once this is non-empty (set it in `config/prod`), only these
    /// exact origins are allowed — the localhost fallback no longer applies.
    #[serde(default)]
    pub cors_allowed_origins: Vec<String>,
    /// Compiling creator source to wasm and introspecting the result.
    #[serde(default)]
    pub transforms: TransformsConfig,
}

impl AppConfig {
    pub fn upload_limit_bytes(&self) -> usize {
        self.upload_limit_mb * 1024 * 1024
    }

    /// What the service graph needs, derived from this (already validated)
    /// configuration.
    pub fn app_settings(&self) -> AppSettings {
        AppSettings {
            upload_limit_bytes: self.upload_limit_bytes(),
            build_job_config: self.transforms.build_job_config(),
            metadata_fuel_limit: self.transforms.limits.metadata_fuel_limit,
        }
    }
}
