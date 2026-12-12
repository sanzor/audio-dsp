use std::os::unix::fs::chown;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};

use tokio::process::Command;

use crate::transform_drafts::processor::build_job_config::{BuildJobConfig, CompileUser};
use crate::transform_drafts::processor::source_guard::reject_filesystem_access;

/// Compiler output (stdout+stderr combined) is capped before being stored as
/// a save's rejection message — rustc diagnostics can be enormous, and this
/// is meant to be genuinely readable, not a raw dump.
const MAX_ERROR_MESSAGE_BYTES: usize = 64 * 1024;

/// The only server environment variables a transform compile inherits:
/// enough for the `cargo` rustup proxy to find its toolchain, nothing else.
/// `CARGO_HOME`/`CARGO_TARGET_DIR` are set explicitly from `BuildJobConfig`.
/// Never add anything that can hold a secret — creator source can read every
/// variable listed here via `env!`.
const INHERITED_ENV_VARS: &[&str] = &["PATH", "HOME", "RUSTUP_HOME", "RUSTUP_TOOLCHAIN"];

static NEXT_JOB_ID: AtomicU64 = AtomicU64::new(0);

/// Scratch-dir name for one build/check job — unique per process run, not
/// tied to any persisted id (there's no more ticket to name it after).
fn next_job_id(prefix: &str) -> String {
    format!(
        "{prefix}-{}-{}",
        std::process::id(),
        NEXT_JOB_ID.fetch_add(1, Ordering::Relaxed)
    )
}

/// Writes `source_code` as a creator transform's `src/lib.rs` plus a
/// backend-authored `Cargo.toml` (the user has no way to add dependencies)
/// into a fresh job directory, and removes that directory again once `run`
/// finishes — shared setup/teardown for both a real build
/// (`compile_transform_source`) and a fast syntax/type check
/// (`check_transform_source`); only the cargo subcommand `run` invokes
/// differs between the two.
async fn with_job_dir<T>(
    config: &BuildJobConfig,
    job_id: &str,
    source_code: &str,
    run: impl AsyncFnOnce(&BuildJobConfig, &std::path::Path) -> Result<T, String>,
) -> Result<T, String> {
    reject_filesystem_access(source_code)?;

    let job_dir = config.build_workdir.join(job_id);
    let src_dir = job_dir.join("src");

    tokio::fs::create_dir_all(&src_dir)
        .await
        .map_err(|e| format!("failed to create build directory: {e}"))?;

    // Package name is the job id, so every job's compiled artifact lands at
    // a unique filename in the shared CARGO_TARGET_DIR (see `run_build`) --
    // without this, two concurrent compiles both produce
    // `transform_build.wasm` and can read back each other's binary.
    let cargo_toml = generate_cargo_toml(&config.sdk_path, job_id);
    let write_result = async {
        tokio::fs::write(job_dir.join("Cargo.toml"), cargo_toml).await?;
        tokio::fs::write(src_dir.join("lib.rs"), source_code).await?;
        match config.compile_user {
            Some(user) => hand_job_dir_to(user, &job_dir).await,
            None => Ok(()),
        }
    }
    .await;

    let result = match write_result {
        Ok(()) => run(config, &job_dir).await,
        Err(e) => Err(format!("failed to write build job source: {e}")),
    };

    if let Err(e) = tokio::fs::remove_dir_all(&job_dir).await {
        tracing::warn!(job_id, error = %e, "failed to clean up build job directory");
    }
    result
}

/// cargo writes `Cargo.lock` into the job dir, so the compile user must own
/// it. Only the per-job dir is chowned; the API keeps ownership of
/// `build_workdir` itself.
async fn hand_job_dir_to(user: CompileUser, job_dir: &Path) -> std::io::Result<()> {
    let paths = [
        job_dir.to_path_buf(),
        job_dir.join("Cargo.toml"),
        job_dir.join("src"),
        job_dir.join("src").join("lib.rs"),
    ];
    tokio::task::spawn_blocking(move || {
        paths
            .iter()
            .try_for_each(|path| chown(path, Some(user.uid), Some(user.gid)))
    })
    .await
    .map_err(std::io::Error::other)?
}

/// Compiles `source_code` as a creator transform's `src/lib.rs` against the
/// pinned transform-sdk contract, targeting wasm32-unknown-unknown. Called
/// synchronously on the Save hot path — there is no async ticket/worker
/// indirection.
///
/// User source is written byte-for-byte (no wrapping) so compiler error line
/// numbers match what the user actually wrote.
pub async fn compile_transform_source(
    config: &BuildJobConfig,
    source_code: &str,
) -> Result<Vec<u8>, String> {
    let job_id = next_job_id("build");
    with_job_dir(config, &job_id, source_code, async |config, job_dir| {
        run_build(config, job_dir, &job_id).await
    })
    .await
}

/// A fast `cargo check` — type/borrow-checks `source_code` without codegen,
/// so it's meaningfully cheaper than `compile_transform_source` and meant to
/// be called synchronously for quick editor feedback before Save.
/// `Ok(())` means it compiles cleanly; no wasm artifact is produced or kept.
pub async fn check_draft_source_code(
    config: &BuildJobConfig,
    source_code: &str,
) -> Result<(), String> {
    with_job_dir(
        config,
        &next_job_id("check"),
        source_code,
        async |config, job_dir| run_check(config, job_dir).await,
    )
    .await
}

async fn run_build(
    config: &BuildJobConfig,
    job_dir: &std::path::Path,
    job_id: &str,
) -> Result<Vec<u8>, String> {
    run_cargo(
        config,
        job_dir,
        &[
            "build",
            "--release",
            "--target",
            "wasm32-unknown-unknown",
            "--offline",
        ],
    )
    .await?;

    // Cargo derives the cdylib artifact name from the package name (set to
    // `job_id` in the generated Cargo.toml), replacing `-` with `_`.
    let artifact_name = job_id.replace('-', "_");
    let wasm_path = config
        .cargo_target_dir
        .join("wasm32-unknown-unknown")
        .join("release")
        .join(format!("{artifact_name}.wasm"));

    let bytes = tokio::fs::read(&wasm_path)
        .await
        .map_err(|e| format!("build succeeded but produced no wasm artifact: {e}"))?;

    // Unlike the per-job source dir, this artifact lives in the *shared*
    // CARGO_TARGET_DIR under its own unique name, so it doesn't get cleaned
    // up by `with_job_dir`'s teardown -- remove it now that it's read.
    if let Err(e) = tokio::fs::remove_file(&wasm_path).await {
        tracing::warn!(job_id, path = %wasm_path.display(), error = %e, "failed to clean up build artifact");
    }

    if bytes.len() as u64 > config.max_wasm_bytes {
        return Err(format!(
            "compiled wasm exceeds size limit ({} bytes > {} byte limit)",
            bytes.len(),
            config.max_wasm_bytes
        ));
    }

    Ok(bytes)
}

async fn run_check(config: &BuildJobConfig, job_dir: &std::path::Path) -> Result<(), String> {
    run_cargo(
        config,
        job_dir,
        &["check", "--target", "wasm32-unknown-unknown", "--offline"],
    )
    .await
}

async fn run_cargo(
    config: &BuildJobConfig,
    job_dir: &std::path::Path,
    args: &[&str],
) -> Result<(), String> {
    // Caps concurrent `cargo build`/`cargo check` child processes -- each is
    // a synchronous, inline release build with `lto = true`, so unbounded
    // concurrency here is unbounded CPU/memory from the HTTP request path.
    let _permit = config
        .compile_semaphore
        .acquire()
        .await
        .map_err(|e| format!("compile semaphore closed: {e}"))?;

    let mut command = Command::new("cargo");
    // The compiled source is creator-controlled, and `env!`/`option_env!`
    // expand at compile time with whatever environment cargo/rustc inherit —
    // with compiler errors echoed back to the user, an inherited environment
    // would hand them JWT_SECRET, DATABASE_URL, etc. This clears only the
    // child's environment (the server's own is untouched); pass through just
    // what the toolchain needs.
    command.env_clear();
    for key in INHERITED_ENV_VARS {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    command
        .args(args)
        .current_dir(job_dir)
        .env("CARGO_TARGET_DIR", &config.cargo_target_dir)
        .env("CARGO_HOME", &config.cargo_home)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // Applied in the child between fork and exec. When the parent is root,
    // std also drops supplementary groups before setuid.
    // HOME points at the job dir so nothing in the toolchain goes looking in
    // the API user's home, which the compile user can't read anyway.
    if let Some(user) = config.compile_user {
        command.uid(user.uid).gid(user.gid).env("HOME", job_dir);
    }

    let child = command
        .spawn()
        .map_err(|e| format!("failed to spawn cargo: {e}"))?;

    let output = match tokio::time::timeout(config.compile_timeout, child.wait_with_output()).await
    {
        Ok(Ok(output)) => output,
        Ok(Err(e)) => return Err(format!("failed to run cargo: {e}")),
        Err(_) => {
            return Err(format!(
                "compile timed out after {}s",
                config.compile_timeout.as_secs()
            ))
        }
    };

    if !output.status.success() {
        let mut combined = output.stdout;
        combined.extend_from_slice(&output.stderr);
        return Err(truncate_output(&combined));
    }

    Ok(())
}

const CARGO_TOML_TEMPLATE: &str = include_str!("templates/transform_build_cargo.toml.tpl");

fn generate_cargo_toml(sdk_path: &std::path::Path, package_name: &str) -> String {
    CARGO_TOML_TEMPLATE
        .replace("__SDK_PATH__", &format!("{sdk_path:?}"))
        .replace("__PACKAGE_NAME__", package_name)
}

fn truncate_output(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    if text.len() <= MAX_ERROR_MESSAGE_BYTES {
        return text.into_owned();
    }
    // `str` slicing panics if the index isn't on a UTF-8 char boundary;
    // compiler error text can contain multi-byte characters anywhere, so
    // walk back to the nearest valid boundary instead of slicing blindly.
    let mut boundary = MAX_ERROR_MESSAGE_BYTES;
    while boundary > 0 && !text.is_char_boundary(boundary) {
        boundary -= 1;
    }
    let mut truncated = text[..boundary].to_string();
    truncated.push_str(&format!(
        "\n...[truncated, {} more bytes]",
        text.len() - boundary
    ));
    truncated
}
