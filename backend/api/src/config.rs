use serde::Deserialize;

fn default_upload_limit_mb() -> usize {
    100
}

#[derive(Debug, Deserialize, Clone)]
pub struct DatabaseConfig {
    pub url: String,
}

#[derive(Debug, Deserialize, Clone)]
pub struct AppConfig {
    #[serde(default = "default_upload_limit_mb")]
    pub upload_limit_mb: usize,
    pub database: DatabaseConfig,
    /// Exact origins allowed to call the API cross-origin. Empty (the dev
    /// default) falls back to allowing any `localhost`/`127.0.0.1`/`0.0.0.0`
    /// origin. Once this is non-empty (set it in `config/prod`), only these
    /// exact origins are allowed — the localhost fallback no longer applies.
    #[serde(default)]
    pub cors_allowed_origins: Vec<String>,
}

impl AppConfig {
    pub fn upload_limit_bytes(&self) -> usize {
        self.upload_limit_mb * 1024 * 1024
    }
}

pub fn load_app_config() -> Result<AppConfig, config::ConfigError> {
    let env_name = std::env::var("APP_ENV").unwrap_or_else(|_| "dev".to_string());

    let base_path = std::env::var("APP_CONFIG_PATH")
        .or_else(|_| std::env::var("CARGO_MANIFEST_DIR"))
        .unwrap_or_else(|_| ".".into());

    tracing::info!("Loading config from base path: {base_path}, env: {env_name}");

    // Plain, comma-separated list, consistent with how FRONTEND_REDIRECT/
    // DATABASE_URL are surfaced via Helm — avoids baking a domain into the
    // image just to change which origins are allowed.
    let cors_allowed_origins: Option<Vec<String>> =
        std::env::var("CORS_ALLOWED_ORIGINS").ok().map(|raw| {
            raw.split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .collect()
        });

    let settings = config::Config::builder()
        .add_source(
            config::File::with_name(&format!("{base_path}/config/{env_name}/settings"))
                .required(true),
        )
        .add_source(config::File::with_name(&format!("{base_path}/config/local")).required(false))
        .add_source(config::Environment::with_prefix("APP").separator("__"))
        // compose/Helm set the plain `DATABASE_URL` var (not `APP__DATABASE__URL`),
        // so accept it directly as an override of `database.url`.
        .set_override_option("database.url", std::env::var("DATABASE_URL").ok())?
        .set_override_option("cors_allowed_origins", cors_allowed_origins)?
        .build()?;

    settings.try_deserialize()
}
