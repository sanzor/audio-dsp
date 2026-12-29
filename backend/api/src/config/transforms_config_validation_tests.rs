use std::path::PathBuf;

use super::{validate_transforms_config, TransformsConfigProblem};
use crate::config::transforms_config::TransformsConfig;

fn problems(config: &TransformsConfig) -> Vec<TransformsConfigProblem> {
    match validate_transforms_config(config) {
        Ok(()) => vec![],
        Err(e) => e.problems,
    }
}

#[test]
fn defaults_are_valid() {
    assert_eq!(problems(&TransformsConfig::default()), vec![]);
}

#[test]
fn zero_compile_timeout_is_rejected() {
    let mut config = TransformsConfig::default();
    config.limits.compile_timeout_secs = 0;
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::ZeroCompileTimeout]
    );
}

#[test]
fn zero_max_concurrent_compiles_is_rejected() {
    let mut config = TransformsConfig::default();
    config.limits.max_concurrent_compiles = 0;
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::ZeroMaxConcurrentCompiles]
    );
}

#[test]
fn zero_max_wasm_bytes_is_rejected() {
    let mut config = TransformsConfig::default();
    config.limits.max_wasm_bytes = 0;
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::ZeroMaxWasmBytes]
    );
}

#[test]
fn zero_metadata_fuel_limit_is_rejected() {
    let mut config = TransformsConfig::default();
    config.limits.metadata_fuel_limit = 0;
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::ZeroMetadataFuelLimit]
    );
}

#[test]
fn gid_without_uid_is_rejected() {
    let mut config = TransformsConfig::default();
    config.compile_user.gid = Some(10001);
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::CompileGidWithoutUid]
    );
}

#[test]
fn root_compile_user_is_rejected() {
    let mut config = TransformsConfig::default();
    config.compile_user.uid = Some(0);
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::CompileUserIsRoot]
    );

    config.compile_user.uid = Some(10001);
    config.compile_user.gid = Some(0);
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::CompileUserIsRoot]
    );
}

#[test]
fn non_root_compile_user_is_valid() {
    let mut config = TransformsConfig::default();
    config.compile_user.uid = Some(10001);
    assert_eq!(problems(&config), vec![]);
}

#[test]
fn sdk_path_without_cargo_toml_is_rejected() {
    let mut config = TransformsConfig::default();
    config.build.sdk_path = PathBuf::from("/definitely/not/the/transform-sdk");
    assert_eq!(
        problems(&config),
        vec![TransformsConfigProblem::SdkPathNotACrate(
            config.build.sdk_path.clone()
        )]
    );
}

#[test]
fn every_problem_is_reported_at_once_and_named_by_key() {
    let mut config = TransformsConfig::default();
    config.limits.compile_timeout_secs = 0;
    config.limits.max_wasm_bytes = 0;

    let error = validate_transforms_config(&config).unwrap_err();
    assert_eq!(error.problems.len(), 2);
    let message = error.to_string();
    assert!(
        message.contains("transforms.limits.compile_timeout_secs"),
        "{message}"
    );
    assert!(
        message.contains("transforms.limits.max_wasm_bytes"),
        "{message}"
    );
}
