//! Checks the `transforms` section before anything uses it. Every rule is
//! checked and every violation reported at once, so one restart fixes them
//! all.

use std::fmt;
use std::path::PathBuf;

use crate::config::transforms_config::TransformsConfig;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransformsConfigProblem {
    ZeroCompileTimeout,
    ZeroMaxConcurrentCompiles,
    ZeroMaxWasmBytes,
    ZeroMetadataFuelLimit,
    /// A gid with no uid would be silently ignored: compiles would run as the
    /// API user.
    CompileGidWithoutUid,
    /// Compiling as root (uid or gid 0) gives creator source the API's
    /// privileges, the thing the compile user exists to prevent.
    CompileUserIsRoot,
    /// `build.sdk_path` must be the transform-sdk crate (a directory holding a
    /// `Cargo.toml`); otherwise every compile fails.
    SdkPathNotACrate(PathBuf),
}

impl fmt::Display for TransformsConfigProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ZeroCompileTimeout => write!(f, "transforms.limits.compile_timeout_secs must be > 0"),
            Self::ZeroMaxConcurrentCompiles => {
                write!(f, "transforms.limits.max_concurrent_compiles must be >= 1")
            }
            Self::ZeroMaxWasmBytes => write!(f, "transforms.limits.max_wasm_bytes must be > 0"),
            Self::ZeroMetadataFuelLimit => {
                write!(f, "transforms.limits.metadata_fuel_limit must be > 0")
            }
            Self::CompileGidWithoutUid => write!(
                f,
                "transforms.compile_user.gid is set but uid is not; set uid too, or neither"
            ),
            Self::CompileUserIsRoot => write!(
                f,
                "transforms.compile_user must not be root (uid/gid 0); compiles must run unprivileged"
            ),
            Self::SdkPathNotACrate(path) => write!(
                f,
                "transforms.build.sdk_path {} is not the transform-sdk crate (no Cargo.toml there)",
                path.display()
            ),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransformsConfigError {
    pub problems: Vec<TransformsConfigProblem>,
}

impl fmt::Display for TransformsConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let problems: Vec<String> = self.problems.iter().map(ToString::to_string).collect();
        write!(f, "invalid transforms config: {}", problems.join("; "))
    }
}

impl std::error::Error for TransformsConfigError {}

pub fn validate_transforms_config(config: &TransformsConfig) -> Result<(), TransformsConfigError> {
    let limits = &config.limits;
    let user = &config.compile_user;
    let checks = [
        (
            limits.compile_timeout_secs == 0,
            TransformsConfigProblem::ZeroCompileTimeout,
        ),
        (
            limits.max_concurrent_compiles == 0,
            TransformsConfigProblem::ZeroMaxConcurrentCompiles,
        ),
        (
            limits.max_wasm_bytes == 0,
            TransformsConfigProblem::ZeroMaxWasmBytes,
        ),
        (
            limits.metadata_fuel_limit == 0,
            TransformsConfigProblem::ZeroMetadataFuelLimit,
        ),
        (
            user.uid.is_none() && user.gid.is_some(),
            TransformsConfigProblem::CompileGidWithoutUid,
        ),
        (
            user.uid == Some(0) || user.gid == Some(0),
            TransformsConfigProblem::CompileUserIsRoot,
        ),
        (
            !config.build.sdk_path.join("Cargo.toml").is_file(),
            TransformsConfigProblem::SdkPathNotACrate(config.build.sdk_path.clone()),
        ),
    ];
    let problems: Vec<TransformsConfigProblem> = checks
        .into_iter()
        .filter(|(failed, _)| *failed)
        .map(|(_, problem)| problem)
        .collect();
    if problems.is_empty() {
        Ok(())
    } else {
        Err(TransformsConfigError { problems })
    }
}

#[cfg(test)]
#[path = "transforms_config_validation_tests.rs"]
mod transforms_config_validation_tests;
