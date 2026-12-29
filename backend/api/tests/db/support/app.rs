use std::sync::OnceLock;

use actix_http::Request;
use actix_web::body::MessageBody;
use actix_web::dev::{Service, ServiceResponse};
use actix_web::http::StatusCode;
use actix_web::{test, App};
use api::app::{configure, AppDeps, AppSettings};
use api::auth::jwt_provider::JwtProvider;
use api::auth::jwt_provider_service::JwtProviderService;
use domain::domain_user::UserId;
use sqlx::PgPool;

const TEST_JWT_SECRET: &str = "db-tests-secret";

/// Token signing and verification both read `JWT_SECRET` from the
/// environment. It is process-global, so it is set exactly once, before any
/// test signs or verifies a token.
pub fn ensure_jwt_secret() {
    static SET: OnceLock<()> = OnceLock::new();
    SET.get_or_init(|| std::env::set_var("JWT_SECRET", TEST_JWT_SECRET));
}

/// The whole API, as `main.rs` mounts it (minus CORS and request tracing),
/// on `pool`, with a compiler that can't build anything.
pub async fn test_app(
    pool: &PgPool,
) -> impl Service<Request, Response = ServiceResponse<impl MessageBody>, Error = actix_web::Error> {
    ensure_jwt_secret();
    let deps = AppDeps::build(pool.clone(), AppSettings::for_tests());
    test::init_service(App::new().configure(|cfg| configure(cfg, &deps))).await
}

/// An `Authorization` header value with a real access token for `user`, as
/// login would issue it.
pub fn bearer(user: UserId, is_admin: bool) -> String {
    ensure_jwt_secret();
    let token = JwtProviderService
        .issue_user_token(user, None, None, is_admin)
        .unwrap();
    format!("Bearer {token}")
}

pub async fn call(pool: &PgPool, user: UserId, req: test::TestRequest) -> StatusCode {
    call_with_body(pool, user, req).await.0
}

/// Sends `req` as `user` (not an admin) and returns the status and body.
pub async fn call_with_body(
    pool: &PgPool,
    user: UserId,
    req: test::TestRequest,
) -> (StatusCode, String) {
    let app = test_app(pool).await;
    let req = req
        .insert_header(("Authorization", bearer(user, false)))
        .to_request();
    let resp = test::call_service(&app, req).await;
    let status = resp.status();
    let body = test::read_body(resp).await;
    (status, String::from_utf8_lossy(&body).into_owned())
}
