//! The `transforms` section of `settings.json`: where creator source is
//! compiled, the limits on a compile, and the user it runs as. Every default
//! lives in a `Default` impl here, nowhere else; `validate_transforms_config`
//! checks the values.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use tokio::sync::Semaphore;

use crate::transform_drafts::processor::build_job_config::{BuildJobConfig, CompileUser};

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TransformsConfig {
    pub build: TransformBuildConfig,
    pub limits: TransformLimitsConfig,
    pub compile_user: CompileUserConfig,
}

/// Filesystem locations a compile uses. The defaults depend on the machine
/// (temp dir, `CARGO_HOME`, `HOME`), so they're computed when the config
/// loads; the container image sets every one of them (see the Dockerfile).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TransformBuildConfig {
    /// The transform-sdk crate the generated per-compile Cargo.toml depends
    /// on. Default: the workspace's `backend/transform-sdk`.
    pub sdk_path: PathBuf,
    /// Per-job scratch directories are created under here and removed after
    /// each build. Default: `<temp dir>/audio-dsp-builds`.
    pub build_workdir: PathBuf,
    /// Shared CARGO_TARGET_DIR, so transform-sdk and its deps compile once.
    /// Default: `<temp dir>/audio-dsp-cargo-target`.
    pub cargo_target_dir: PathBuf,
    /// CARGO_HOME for compiles (must hold the pre-fetched registry; builds run
    /// `--offline`). Default: `$CARGO_HOME`, else `$HOME/.cargo`, else
    /// `/root/.cargo`.
    pub cargo_home: PathBuf,
}

impl Default for TransformBuildConfig {
    fn default() -> Self {
        let cargo_home = match std::env::var("CARGO_HOME") {
            Ok(cargo_home) => PathBuf::from(cargo_home),
            Err(_) => PathBuf::from(std::env::var("HOME").unwrap_or_else(|_| "/root".to_string()))
                .join(".cargo"),
        };
        Self {
            sdk_path: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../transform-sdk"),
            build_workdir: std::env::temp_dir().join("audio-dsp-builds"),
            cargo_target_dir: std::env::temp_dir().join("audio-dsp-cargo-target"),
            cargo_home,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct TransformLimitsConfig {
    /// Wall-clock limit on one `cargo build`/`cargo check`, in seconds. A cold
    /// target dir (first compile after a fresh image/cache) needs more.
    pub compile_timeout_secs: u64,
    /// How many compiles may run at once; each is a release build with
    /// `lto = true`, so this caps CPU/memory taken from the request path.
    pub max_concurrent_compiles: usize,
    /// Largest compiled `.wasm` accepted, in bytes.
    pub max_wasm_bytes: u64,
    /// Wasmtime fuel (roughly, instructions) allowed for reading a compiled
    /// module's exported metadata (see `agents/invariants.md`).
    pub metadata_fuel_limit: u64,
}

impl Default for TransformLimitsConfig {
    fn default() -> Self {
        Self {
            compile_timeout_secs: 60,
            max_concurrent_compiles: 4,
            max_wasm_bytes: 5 * 1024 * 1024,
            metadata_fuel_limit: 10_000_000,
        }
    }
}

/// The unprivileged user cargo runs as (see `BuildJobConfig::compile_user`).
/// No `uid` means compiles run as the API's own user: local dev only.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct CompileUserConfig {
    /// Numeric uid. Unset: run as the API user.
    pub uid: Option<u32>,
    /// Numeric gid. Unset: same as `uid`.
    pub gid: Option<u32>,
}

impl CompileUserConfig {
    pub fn compile_user(&self) -> Option<CompileUser> {
        self.uid.map(|uid| CompileUser {
            uid,
            gid: self.gid.unwrap_or(uid),
        })
    }
}

impl TransformsConfig {
    pub fn compile_timeout(&self) -> Duration {
        Duration::from_secs(self.limits.compile_timeout_secs)
    }

    pub fn build_job_config(&self) -> BuildJobConfig {
        BuildJobConfig {
            sdk_path: self.build.sdk_path.clone(),
            build_workdir: self.build.build_workdir.clone(),
            cargo_target_dir: self.build.cargo_target_dir.clone(),
            cargo_home: self.build.cargo_home.clone(),
            compile_timeout: self.compile_timeout(),
            max_wasm_bytes: self.limits.max_wasm_bytes,
            compile_user: self.compile_user.compile_user(),
            compile_semaphore: Arc::new(Semaphore::new(self.limits.max_concurrent_compiles)),
        }
    }
}

#[cfg(test)]
#[path = "transforms_config_tests.rs"]
mod transforms_config_tests;
