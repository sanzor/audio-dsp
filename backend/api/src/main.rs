use actix_web::{App, HttpServer};
use api::app::{AppDeps, AppSettings};
use rand::Rng;
use tracing_actix_web::TracingLogger;
use tracing_subscriber::{fmt, layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

fn main() -> std::io::Result<()> {
    // Match the "root .env + .env.<env>" workflow, but keep
    // explicit ordering and allow OS env vars to win over dotenv.
    load_env_files();
    init_tracing("api");

    let app_config = api::config::load_app_config()
        .map_err(|e| std::io::Error::other(format!("failed to load app config: {e}")))?;

    actix_web::rt::System::new().block_on(async { start_server(app_config).await })
}

fn init_tracing(service_name: &str) {
    let log_level = std::env::var("LOG_LEVEL").unwrap_or_else(|_| "info".to_string());
    let sampling_ratio = std::env::var("LOG_SAMPLING_RATIO")
        .ok()
        .and_then(|v| v.parse::<f64>().ok())
        .map(|v| v.clamp(0.0, 1.0))
        .unwrap_or(1.0);

    let filter_layer =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(&log_level));
    let filter_layer = match format!("{service_name}=debug").parse() {
        Ok(directive) => filter_layer.add_directive(directive),
        Err(_) => filter_layer,
    };

    let sampling_layer = tracing_subscriber::filter::filter_fn(move |metadata| {
        if metadata.level() <= &tracing::Level::WARN {
            return true;
        }
        rand::rng().random_bool(sampling_ratio)
    });

    let fmt_layer = fmt::layer()
        .json()
        .flatten_event(true)
        .with_current_span(true)
        .with_span_list(true)
        .with_target(true)
        .with_timer(fmt::time::UtcTime::rfc_3339());

    let _ = tracing_subscriber::registry()
        .with(filter_layer)
        .with(sampling_layer)
        .with(fmt_layer)
        .try_init();
}

fn load_env_files() {
    use std::collections::HashSet;
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};

    fn load_layered_env_file(
        path: &Path,
        preexisting_keys: &HashSet<OsString>,
        loaded_keys: &mut HashSet<OsString>,
    ) {
        if !path.exists() {
            return;
        }

        let iter = match dotenvy::from_path_iter(path) {
            Ok(iter) => iter,
            Err(_) => return,
        };

        for item in iter {
            let Ok((key, val)) = item else { continue };
            let key_os: OsString = key.clone().into();

            // Preserve real environment variables (shell/VS Code env injection), but allow
            // later dotenv layers to override earlier dotenv layers.
            let can_set = !preexisting_keys.contains(&key_os) || loaded_keys.contains(&key_os);
            if can_set {
                std::env::set_var(&key, &val);
                loaded_keys.insert(key_os);
            }
        }
    }

    let preexisting_keys: HashSet<OsString> = std::env::vars_os().map(|(k, _)| k).collect();
    let mut loaded_keys: HashSet<OsString> = HashSet::new();

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir.join("../..");

    // Defaults (committed)
    load_layered_env_file(
        &manifest_dir.join("dev.env"),
        &preexisting_keys,
        &mut loaded_keys,
    );

    // Root env (gitignored) + env-specific root override (gitignored)
    let root_env = repo_root.join(".env");
    load_layered_env_file(&root_env, &preexisting_keys, &mut loaded_keys);

    let app_env = std::env::var("APP_ENV").unwrap_or_else(|_| "dev".to_string());
    load_layered_env_file(
        &repo_root.join(format!(".env.{app_env}")),
        &preexisting_keys,
        &mut loaded_keys,
    );

    // Service overrides (gitignored)
    load_layered_env_file(
        &manifest_dir.join(".env"),
        &preexisting_keys,
        &mut loaded_keys,
    );
}

async fn start_server(app_config: api::config::AppConfig) -> std::io::Result<()> {
    let host = std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3080);
    let pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(20)
        .acquire_timeout(std::time::Duration::from_secs(5))
        .connect(&app_config.database.url)
        .await
        .map_err(|e| std::io::Error::other(e.to_string()))?;

    if std::env::var("RUN_MIGRATIONS")
        .map(|v| v == "true")
        .unwrap_or(false)
    {
        tracing::info!("RUN_MIGRATIONS=true, applying pending migrations");
        sqlx::migrate!("../../database/audio_db/migrations")
            .run(&pool)
            .await
            .map_err(|e| std::io::Error::other(e.to_string()))?;
    }

    let settings: AppSettings = app_config.app_settings();
    match settings.build_job_config.compile_user {
        Some(user) => tracing::info!(uid = user.uid, gid = user.gid, "transform compiles run as a separate user"),
        None => tracing::warn!(
            "transforms.compile_user.uid (APP__TRANSFORMS__COMPILE_USER__UID) is unset: transform compiles run as the API user and can read its environment and files; dev only"
        ),
    }
    let deps = AppDeps::build(pool, settings);

    println!("Server running at http://{host}:{port}");

    let cors_allowed_origins = app_config.cors_allowed_origins.clone();

    let server = HttpServer::new(move || {
        let allowed_origins = cors_allowed_origins.clone();
        let cors = actix_cors::Cors::default()
            .allowed_origin_fn(move |origin, _| {
                if allowed_origins.is_empty() {
                    // Dev default: no explicit allowlist configured, so fall
                    // back to permitting any localhost-ish origin.
                    let o = origin.as_bytes();
                    return o.starts_with(b"http://localhost:")
                        || o.starts_with(b"http://127.0.0.1:")
                        || o.starts_with(b"http://0.0.0.0:")
                        || o.starts_with(b"https://localhost:");
                }
                origin
                    .to_str()
                    .map(|o| allowed_origins.iter().any(|allowed| allowed == o))
                    .unwrap_or(false)
            })
            .allowed_methods(vec!["GET", "POST", "PUT", "DELETE", "OPTIONS"])
            .allow_any_header()
            .supports_credentials()
            .max_age(3600);

        // CORS and tracing wrap the whole app, so they stay here: a
        // ServiceConfig can't wrap the root. Everything else, auth included,
        // is in `api::app::configure`, shared with the integration tests.
        App::new()
            .wrap(cors)
            .wrap(TracingLogger::default())
            .configure(|cfg| api::app::configure(cfg, &deps))
    })
    .bind((host.as_str(), port))?
    .run();

    let server_handle = server.handle();
    tokio::spawn(server);

    tokio::signal::ctrl_c().await.ok();
    tracing::info!("received ctrl+c, shutting down");
    server_handle.stop(true).await;

    Ok(())
}
