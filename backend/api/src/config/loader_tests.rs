use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use super::{load_app_config_from, ConfigInputs, ConfigLoadError};
use crate::config::app_config::AppConfig;
use crate::config::transforms_config::TransformLimitsConfig;
use crate::config::transforms_config_validation::TransformsConfigProblem;

static NEXT_DIR: AtomicU64 = AtomicU64::new(0);

/// A throwaway `<base>/config/test/settings.json` holding `settings_json`,
/// plus `env` as the whole environment.
fn inputs(settings_json: &str, env: &[(&str, &str)]) -> ConfigInputs {
    let base = std::env::temp_dir().join(format!(
        "api-config-test-{}-{}",
        std::process::id(),
        NEXT_DIR.fetch_add(1, Ordering::Relaxed)
    ));
    let dir = base.join("config").join("test");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("settings.json"), settings_json).unwrap();
    ConfigInputs {
        base_path: base.to_string_lossy().into_owned(),
        env_name: "test".to_string(),
        env: env
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
    }
}

/// Loads `settings_json` with `env`, then removes the throwaway directory.
fn load(settings_json: &str, env: &[(&str, &str)]) -> Result<AppConfig, ConfigLoadError> {
    let inputs = inputs(settings_json, env);
    let base = PathBuf::from(&inputs.base_path);
    let result = load_app_config_from(inputs);
    let _ = std::fs::remove_dir_all(base);
    result
}

const MINIMAL: &str = r#"{ "database": { "url": "postgres://x" } }"#;

#[test]
fn absent_transforms_section_uses_defaults() {
    let config = load(MINIMAL, &[]).unwrap();
    assert_eq!(config.transforms.limits, TransformLimitsConfig::default());
    assert_eq!(config.transforms.compile_user.uid, None);
}

#[test]
fn json_overrides_defaults() {
    let json = r#"{
        "database": { "url": "postgres://x" },
        "transforms": {
            "limits": { "compile_timeout_secs": 120, "max_concurrent_compiles": 2 },
            "compile_user": { "uid": 10001, "gid": 10002 }
        }
    }"#;
    let config = load(json, &[]).unwrap();
    assert_eq!(config.transforms.limits.compile_timeout_secs, 120);
    assert_eq!(config.transforms.limits.max_concurrent_compiles, 2);
    assert_eq!(config.transforms.limits.max_wasm_bytes, 5 * 1024 * 1024);
    assert_eq!(config.transforms.compile_user.uid, Some(10001));
    assert_eq!(config.transforms.compile_user.gid, Some(10002));
}

#[test]
fn env_overrides_json() {
    let json = r#"{
        "database": { "url": "postgres://x" },
        "transforms": { "limits": { "compile_timeout_secs": 60 } }
    }"#;
    let sdk = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../transform-sdk");
    let sdk = sdk.to_string_lossy().into_owned();
    let env = [
        ("APP__TRANSFORMS__LIMITS__COMPILE_TIMEOUT_SECS", "300"),
        ("APP__TRANSFORMS__COMPILE_USER__UID", "10001"),
        ("APP__TRANSFORMS__BUILD__SDK_PATH", sdk.as_str()),
        ("APP__TRANSFORMS__BUILD__CARGO_TARGET_DIR", "/opt/target"),
    ];
    let config = load(json, &env).unwrap();
    assert_eq!(config.transforms.limits.compile_timeout_secs, 300);
    assert_eq!(config.transforms.compile_user.uid, Some(10001));
    assert_eq!(config.transforms.build.sdk_path, PathBuf::from(sdk));
    assert_eq!(
        config.transforms.build.cargo_target_dir,
        PathBuf::from("/opt/target")
    );
}

#[test]
fn unparseable_env_value_is_an_error() {
    let env = [("APP__TRANSFORMS__COMPILE_USER__UID", "builder")];
    let result = load(MINIMAL, &env);
    assert!(
        matches!(result, Err(ConfigLoadError::Source(_))),
        "{result:?}"
    );
}

#[test]
fn unknown_transforms_key_is_an_error() {
    let env = [("APP__TRANSFORMS__LIMITS__COMPILE_TIMEOUT", "300")];
    let result = load(MINIMAL, &env);
    assert!(
        matches!(result, Err(ConfigLoadError::Source(_))),
        "{result:?}"
    );
}

#[test]
fn legacy_transform_env_vars_are_rejected_with_their_replacement() {
    let env = [("TRANSFORM_COMPILE_UID", "10001")];
    let error = load(MINIMAL, &env).unwrap_err();
    assert!(
        matches!(error, ConfigLoadError::LegacyEnvVars(_)),
        "{error:?}"
    );
    assert!(
        error
            .to_string()
            .contains("TRANSFORM_COMPILE_UID -> APP__TRANSFORMS__COMPILE_USER__UID"),
        "{error}"
    );
}

#[test]
fn invalid_transforms_values_fail_loading() {
    let env = [("APP__TRANSFORMS__LIMITS__MAX_CONCURRENT_COMPILES", "0")];
    let error = load(MINIMAL, &env).unwrap_err();
    match error {
        ConfigLoadError::Transforms(e) => {
            assert_eq!(
                e.problems,
                vec![TransformsConfigProblem::ZeroMaxConcurrentCompiles]
            )
        }
        other => panic!("expected a transforms error, got {other:?}"),
    }
}

#[test]
fn plain_database_url_still_overrides() {
    let env = [("DATABASE_URL", "postgres://from-env")];
    let config = load(MINIMAL, &env).unwrap();
    assert_eq!(config.database.url, "postgres://from-env");
}

#[test]
fn shipped_settings_files_load() {
    for env_name in ["dev", "prod"] {
        let inputs = ConfigInputs {
            base_path: env!("CARGO_MANIFEST_DIR").to_string(),
            env_name: env_name.to_string(),
            env: Default::default(),
        };
        if let Err(e) = load_app_config_from(inputs) {
            panic!("config/{env_name}/settings.json: {e}");
        }
    }
}
