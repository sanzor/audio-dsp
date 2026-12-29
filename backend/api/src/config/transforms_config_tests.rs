use std::path::PathBuf;
use std::time::Duration;

use super::{CompileUserConfig, TransformLimitsConfig, TransformsConfig};

#[test]
fn defaults_are_the_documented_values() {
    let config = TransformsConfig::default();
    assert_eq!(
        config.limits,
        TransformLimitsConfig {
            compile_timeout_secs: 60,
            max_concurrent_compiles: 4,
            max_wasm_bytes: 5 * 1024 * 1024,
            metadata_fuel_limit: 10_000_000,
        }
    );
    assert_eq!(config.compile_user, CompileUserConfig::default());
    assert_eq!(
        config.build.sdk_path,
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../transform-sdk")
    );
    assert_eq!(
        config.build.build_workdir,
        std::env::temp_dir().join("audio-dsp-builds")
    );
    assert_eq!(
        config.build.cargo_target_dir,
        std::env::temp_dir().join("audio-dsp-cargo-target")
    );
}

#[test]
fn missing_fields_fall_back_to_defaults() {
    let config: TransformsConfig =
        serde_json::from_str(r#"{ "limits": { "compile_timeout_secs": 300 } }"#).unwrap();
    assert_eq!(config.limits.compile_timeout_secs, 300);
    assert_eq!(config.limits.max_concurrent_compiles, 4);
    assert_eq!(config.build, TransformsConfig::default().build);
}

#[test]
fn unknown_fields_are_rejected() {
    let typo =
        serde_json::from_str::<TransformsConfig>(r#"{ "limits": { "compile_timeout": 300 } }"#);
    assert!(typo.is_err());
}

#[test]
fn build_job_config_carries_every_value() {
    let mut config = TransformsConfig::default();
    config.limits.compile_timeout_secs = 7;
    config.limits.max_concurrent_compiles = 2;
    config.limits.max_wasm_bytes = 99;
    config.compile_user.uid = Some(10001);

    let job = config.build_job_config();
    assert_eq!(job.compile_timeout, Duration::from_secs(7));
    assert_eq!(job.compile_semaphore.available_permits(), 2);
    assert_eq!(job.max_wasm_bytes, 99);
    assert_eq!(job.sdk_path, config.build.sdk_path);
    let user = job.compile_user.unwrap();
    assert_eq!((user.uid, user.gid), (10001, 10001), "gid defaults to uid");
}

#[test]
fn explicit_gid_is_used() {
    let user = CompileUserConfig {
        uid: Some(10001),
        gid: Some(20002),
    }
    .compile_user()
    .unwrap();
    assert_eq!((user.uid, user.gid), (10001, 20002));
}

#[test]
fn no_uid_means_no_compile_user() {
    assert!(CompileUserConfig::default().compile_user().is_none());
}
