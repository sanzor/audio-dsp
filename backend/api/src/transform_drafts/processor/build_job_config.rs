use std::{path::PathBuf, sync::Arc, time::Duration};

use tokio::sync::Semaphore;

#[derive(Clone)]
pub struct BuildJobConfig {
    /// Path to the transform-sdk crate the generated Cargo.toml depends on.
    pub sdk_path: PathBuf,
    /// Per-job scratch directories are created under here and removed after
    /// each build.
    pub build_workdir: PathBuf,
    /// Shared, persistent CARGO_TARGET_DIR so transform-sdk and its deps
    /// compile once and are reused across jobs; only the tiny per-job crate
    /// rebuilds each time.
    pub cargo_target_dir: PathBuf,
    /// Shared, pre-warmed CARGO_HOME so `--offline` never needs network.
    pub cargo_home: PathBuf,
    pub compile_timeout: Duration,
    pub max_wasm_bytes: u64,
    /// The unprivileged user cargo runs as. Creator source is
    /// attacker-controlled and rustc reads files at compile time, so a
    /// compile running as the API's own user could read
    /// `/proc/<api-pid>/environ` (every server secret) or any file the API
    /// can. A different uid can't. `None` runs cargo as the API's user —
    /// local dev only; the container image always sets it. Changing uid
    /// requires the API to run as root (or with CAP_SETUID/CAP_SETGID).
    pub compile_user: Option<CompileUser>,
    /// Caps how many `cargo build`/`cargo check` child processes run at
    /// once. Each save is a synchronous, inline release build with
    /// `lto = true`; with no cap, concurrent saves can exhaust CPU/memory
    /// without bound.
    pub compile_semaphore: Arc<Semaphore>,
}

#[derive(Clone, Copy, Debug)]
pub struct CompileUser {
    pub uid: u32,
    pub gid: u32,
}

impl CompileUser {
    /// Reads `TRANSFORM_COMPILE_UID` / `TRANSFORM_COMPILE_GID` (GID defaults
    /// to the UID). Unset means `None`; a value that's set but unparseable is
    /// a startup error rather than a silent fallback to compiling as the API
    /// user.
    pub fn from_env() -> std::io::Result<Option<Self>> {
        let uid = match parse_id_var("TRANSFORM_COMPILE_UID")? {
            Some(uid) => uid,
            None => return Ok(None),
        };
        let gid = parse_id_var("TRANSFORM_COMPILE_GID")?.unwrap_or(uid);
        Ok(Some(Self { uid, gid }))
    }
}

fn parse_id_var(name: &str) -> std::io::Result<Option<u32>> {
    match std::env::var(name) {
        Ok(value) => value.trim().parse().map(Some).map_err(|e| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("{name}={value:?} is not a valid numeric id: {e}"),
            )
        }),
        Err(_) => Ok(None),
    }
}
