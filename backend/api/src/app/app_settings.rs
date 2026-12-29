use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;

use crate::transform_drafts::processor::build_job_config::BuildJobConfig;

/// What the service graph needs from configuration. `main.rs` derives it from
/// the loaded config (`AppConfig::app_settings`); tests use `for_tests`.
#[derive(Clone)]
pub struct AppSettings {
    /// Request body limit, also the multipart upload limit for tracks and
    /// sources.
    pub upload_limit_bytes: usize,
    pub build_job_config: BuildJobConfig,
    /// Fuel for the post-compile metadata introspection (see
    /// `agents/invariants.md`).
    pub metadata_fuel_limit: u64,
}

impl AppSettings {
    /// Settings for in-process tests: a compiler config that can't build
    /// anything (tests that need a real compile use
    /// `transform_compile_pipeline`) and a 1 MiB upload limit.
    pub fn for_tests() -> Self {
        Self {
            upload_limit_bytes: 1024 * 1024,
            build_job_config: BuildJobConfig {
                sdk_path: PathBuf::from("unused"),
                build_workdir: std::env::temp_dir(),
                cargo_target_dir: std::env::temp_dir(),
                cargo_home: std::env::temp_dir(),
                compile_timeout: Duration::from_secs(1),
                max_wasm_bytes: 1,
                compile_user: None,
                compile_semaphore: Arc::new(Semaphore::new(1)),
            },
            metadata_fuel_limit: 1,
        }
    }
}
