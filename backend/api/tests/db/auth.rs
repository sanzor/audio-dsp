//! Auth: password login (S1) and token purposes (S8)
//!
//! The real route tree: `/auth` handlers, `AuthProviderService`, user
//! providers and Postgres. `GET /v1/me/bootstrap` stands in for any route
//! behind `JwtAuthMiddleware`.

use actix_web::cookie::Cookie;
use actix_web::http::StatusCode;
use actix_web::test;
use api::auth::jwt_provider::JwtProvider;
use api::auth::jwt_provider_service::JwtProviderService;
use serde_json::json;
use sqlx::PgPool;

use crate::support::{bearer, ensure_jwt_secret, test_app};

const EMAIL: &str = "alice@test";
const PASSWORD: &str = "correct horse battery staple";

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

fn cookie<B>(resp: &actix_web::dev::ServiceResponse<B>, name: &str) -> String {
    resp.response()
        .cookies()
        .find(|c| c.name() == name)
        .map(|c| c.value().to_owned())
        .unwrap_or_else(|| panic!("response has no {name} cookie"))
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn register_stores_a_hash_not_the_password(pool: PgPool) {
    let app = test_app(&pool).await;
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
    let app = test_app(&pool).await;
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
    let app = test_app(&pool).await;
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
    let app = test_app(&pool).await;

    let resp = test::call_service(&app, login_req("legacy@test", "test").to_request()).await;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn only_access_tokens_authenticate(pool: PgPool) {
    let app = test_app(&pool).await;
    test::call_service(&app, register_req().to_request()).await;
    let login = test::call_service(&app, login_req(EMAIL, PASSWORD).to_request()).await;
    let access = cookie(&login, "auth_token");
    let refresh = cookie(&login, "refresh_token");
    ensure_jwt_secret();
    let verification = JwtProviderService.issue_verification_token(1).unwrap();

    let with_bearer = |token: &str| {
        test::TestRequest::get()
            .uri("/v1/me/bootstrap")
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
    let app = test_app(&pool).await;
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
    let app = test_app(&pool).await;

    let list = |token: Option<String>| {
        let req = test::TestRequest::get().uri("/users");
        match token {
            Some(t) => req.insert_header(("Authorization", t)).to_request(),
            None => req.to_request(),
        }
    };
    let user_token = bearer(1, false);
    let admin_token = bearer(2, true);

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
        .insert_header(("Authorization", user_token))
        .set_json(json!({ "password": "pwned" }))
        .to_request();
    assert_eq!(
        test::call_service(&app, reset).await.status(),
        StatusCode::FORBIDDEN
    );
}
