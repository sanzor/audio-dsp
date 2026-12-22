//! Auth: password login (S1) and token purposes (S8)
//!
//! Real `/auth` handlers, `AuthProviderService`, user providers and Postgres.
//! A `/protected` scope behind the real `JwtAuthMiddleware` stands in for any
//! authenticated API route.

use std::sync::Arc;

use actix_web::cookie::Cookie;
use actix_web::http::StatusCode;
use actix_web::{test, web, App, HttpResponse};
use api::auth::auth_app_data::AuthAppData;
use api::auth::auth_provider_service::AuthProviderService;
use api::auth::jwt_provider::JwtProvider;
use api::auth::jwt_provider_service::JwtProviderService;
use api::auth::mock_email_sender::MockEmailSender;
use api::controllers::auth_controller;
use api::memberships::data_provider::memberships_data_provider_service::PostgresMembershipsDataProvider;
use api::memberships::memberships_provider_service::MembershipsProviderService;
use api::middlewares::jwt::JwtAuthMiddleware;
use api::users::data_provider::user_data_provider_service::UserDataProviderService;
use api::users::user_provider_service::UserProviderService;
use serde_json::json;
use sqlx::PgPool;

const EMAIL: &str = "alice@test";
const PASSWORD: &str = "correct horse battery staple";

fn auth_app_data(pool: &PgPool) -> AuthAppData {
    // Token signing reads JWT_SECRET from the environment.
    std::env::set_var("JWT_SECRET", "db-tests-secret");
    let jwt_provider: Arc<dyn JwtProvider> = Arc::new(JwtProviderService);
    AuthAppData {
        auth_provider: Arc::new(AuthProviderService::new(
            Arc::new(UserProviderService::new(Arc::new(
                UserDataProviderService::new(pool.clone()),
            ))),
            Arc::new(MembershipsProviderService::new(Arc::new(
                PostgresMembershipsDataProvider::new(pool.clone()),
            ))),
            Arc::clone(&jwt_provider),
            Arc::new(MockEmailSender),
        )),
        jwt_provider,
    }
}

async fn protected() -> HttpResponse {
    HttpResponse::Ok().finish()
}

macro_rules! app {
    ($pool:expr) => {
        test::init_service(
            App::new()
                .app_data(web::Data::new(auth_app_data($pool)))
                .service(web::scope("/auth").configure(auth_controller::init))
                .service(
                    web::scope("/protected")
                        .wrap(JwtAuthMiddleware)
                        .route("", web::get().to(protected)),
                ),
        )
        .await
    };
}

fn register_req() -> test::TestRequest {
    test::TestRequest::post()
        .uri("/auth/register")
        .set_json(json!({ "email": EMAIL, "password": PASSWORD, "name": "Alice" }))
}

fn login_req(email: &str, password: &str) -> test::TestRequest {
    test::TestRequest::post()
        .uri("/auth/login")
        .set_json(json!({ "email": email, "password": password }))
}

fn cookie(resp: &actix_web::dev::ServiceResponse, name: &str) -> String {
    resp.response()
        .cookies()
        .find(|c| c.name() == name)
        .map(|c| c.value().to_owned())
        .unwrap_or_else(|| panic!("response has no {name} cookie"))
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn register_stores_a_hash_not_the_password(pool: PgPool) {
    let app = app!(&pool);
    let resp = test::call_service(&app, register_req().to_request()).await;
    assert_eq!(resp.status(), StatusCode::CREATED);

    let stored: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE email = $1")
        .bind(EMAIL)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_ne!(stored, PASSWORD);
    assert!(stored.starts_with("$argon2id$"), "stored: {stored}");
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn login_requires_the_right_password(pool: PgPool) {
    let app = app!(&pool);
    test::call_service(&app, register_req().to_request()).await;

    let ok = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
    assert_eq!(ok.status(), StatusCode::OK);

    let wrong = test::call_service(&app, login_req(EMAIL, "wrong").to_request()).await;
    assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);

    let unknown = test::call_service(&app, login_req("nobody@test", PASSWORD).to_request()).await;
    assert_eq!(unknown.status(), StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn inactive_user_cannot_log_in(pool: PgPool) {
    let app = app!(&pool);
    test::call_service(&app, register_req().to_request()).await;
    sqlx::query("UPDATE users SET is_active = false WHERE email = $1")
        .bind(EMAIL)
        .execute(&pool)
        .await
        .unwrap();

    let resp = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn legacy_plaintext_password_row_cannot_log_in(pool: PgPool) {
    sqlx::query("INSERT INTO users (email, name, password_hash) VALUES ($1, 'Legacy', 'test')")
        .bind("legacy@test")
        .execute(&pool)
        .await
        .unwrap();
    let app = app!(&pool);

    let resp = test::call_service(&app, login_req("legacy@test", "test").to_request()).await;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn only_access_tokens_authenticate(pool: PgPool) {
    let app = app!(&pool);
    test::call_service(&app, register_req().to_request()).await;
    let login = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
    let access = cookie(&login, "auth_token");
    let refresh = cookie(&login, "refresh_token");
    let verification = JwtProviderService.issue_verification_token(1).unwrap();

    let with_bearer = |token: &str| {
        test::TestRequest::get()
            .uri("/protected")
            .insert_header(("Authorization", format!("Bearer {token}")))
            .to_request()
    };
    assert_eq!(
        test::call_service(&app, with_bearer(&access))
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        test::call_service(&app, with_bearer(&refresh))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        test::call_service(&app, with_bearer(&verification))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn refresh_rereads_the_user(pool: PgPool) {
    let app = app!(&pool);
    test::call_service(&app, register_req().to_request()).await;
    let login = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
    let refresh = cookie(&login, "refresh_token");
    let refresh_req = || {
        test::TestRequest::post()
            .uri("/auth/refresh")
            .cookie(Cookie::new("refresh_token", refresh.clone()))
            .to_request()
    };

    let ok = test::call_service(&app, refresh_req()).await;
    assert_eq!(ok.status(), StatusCode::OK);

    sqlx::query("DELETE FROM users WHERE email = $1")
        .bind(EMAIL)
        .execute(&pool)
        .await
        .unwrap();
    let gone = test::call_service(&app, refresh_req()).await;
    assert_eq!(gone.status(), StatusCode::UNAUTHORIZED);
}

// ── S2: `/users` is super-admin only ────────────────────────────────────

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn users_api_is_super_admin_only(pool: PgPool) {
    use api::controllers::user_controller;
    use api::middlewares::permissions_context::permissions_context_middleware::PermissionsContextMiddleware;
    use api::users::users_app_data::UsersAppData;

    std::env::set_var("JWT_SECRET", "db-tests-secret");
    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(UsersAppData {
                user_provider: Arc::new(UserProviderService::new(Arc::new(
                    UserDataProviderService::new(pool.clone()),
                ))),
            }))
            .service(
                web::scope("/users")
                    .wrap(PermissionsContextMiddleware::super_admin_users())
                    .wrap(JwtAuthMiddleware)
                    .configure(user_controller::init),
            ),
    )
    .await;

    let list = |token: Option<String>| {
        let req = test::TestRequest::get().uri("/users");
        match token {
            Some(t) => req
                .insert_header(("Authorization", format!("Bearer {t}")))
                .to_request(),
            None => req.to_request(),
        }
    };
    let user_token = JwtProviderService
        .issue_user_token(1, Some("u"), Some("u@test"), false)
        .unwrap();
    let admin_token = JwtProviderService
        .issue_user_token(2, Some("a"), Some("a@test"), true)
        .unwrap();

    assert_eq!(
        test::call_service(&app, list(None)).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        test::call_service(&app, list(Some(user_token.clone())))
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        test::call_service(&app, list(Some(admin_token)))
            .await
            .status(),
        StatusCode::OK
    );

    // A normal user can't reset someone else's password either.
    let reset = test::TestRequest::put()
        .uri("/users/2")
        .insert_header(("Authorization", format!("Bearer {user_token}")))
        .set_json(json!({ "password": "pwned" }))
        .to_request();
    assert_eq!(
        test::call_service(&app, reset).await.status(),
        StatusCode::FORBIDDEN
    );
}
