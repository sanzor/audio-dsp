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
    /// Wall-clock limit on one cargo invocation.
    pub compile_timeout: Duration,
    /// Largest compiled `.wasm` accepted, in bytes.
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

/// Built from the `transforms.compile_user` config section
/// (`CompileUserConfig`).
#[derive(Clone, Copy, Debug)]
pub struct CompileUser {
    pub uid: u32,
    pub gid: u32,
}
