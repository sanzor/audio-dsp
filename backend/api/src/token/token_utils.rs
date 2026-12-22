use std::env;

use domain::domain_user::UserId;
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};

use crate::dtos::claims::Claims;

/// Every token carries a `purpose`; only `access` tokens authenticate API
/// requests (see `verify_access_token`). The others are single-use
/// credentials for their own endpoint.
pub(crate) const ACCESS_PURPOSE: &str = "access";
pub(crate) const REFRESH_PURPOSE: &str = "refresh";
pub(crate) const VERIFICATION_PURPOSE: &str = "verification";
pub(crate) const INVITE_PURPOSE: &str = "invite";

pub(crate) fn create_access_token(
    user_id: UserId,
    name: Option<&str>,
    email: Option<&str>,
    is_admin: bool,
) -> Result<String, String> {
    create_token(
        user_id,
        email,
        name,
        is_admin,
        None,
        Some(ACCESS_PURPOSE),
        None,
        60 * 8,
    )
}

pub(crate) fn create_refresh_token(
    user_id: UserId,
    name: Option<&str>,
    email: Option<&str>,
    is_admin: bool,
) -> Result<String, String> {
    create_token(
        user_id,
        email,
        name,
        is_admin,
        None,
        Some(REFRESH_PURPOSE),
        None,
        60 * 24 * 7,
    )
}

pub(crate) fn create_verification_token(user_id: UserId) -> Result<String, String> {
    create_token(
        user_id,
        None,
        None,
        false,
        None,
        Some(VERIFICATION_PURPOSE),
        None,
        60 * 24,
    )
}

/// Invite token embeds the invitee's email in the `email` field.
/// The `user_id` field is set to 0 because the invitee may not have an account yet.
pub(crate) fn create_invite_token(
    invitee_email: &str,
    workspace_id: i32,
    role: &str,
) -> Result<String, String> {
    create_token(
        0,
        Some(invitee_email),
        None,
        false,
        Some(workspace_id),
        Some(INVITE_PURPOSE),
        Some(role),
        60 * 24 * 7,
    )
}

// Flat positional args mirror `Claims`; folding them into a params struct is
// a separate refactor of every call site.
#[allow(clippy::too_many_arguments)]
pub(crate) fn create_token(
    user_id: UserId,
    email: Option<&str>,
    name: Option<&str>,
    is_admin: bool,
    workspace_id: Option<i32>,
    purpose: Option<&str>,
    role: Option<&str>,
    minutes: i64,
) -> Result<String, String> {
    let secret = jwt_secret()?;
    let expiration = match chrono::Utc::now().checked_add_signed(chrono::Duration::minutes(minutes))
    {
        Some(at) => at.timestamp() as usize,
        None => return Err("token expiry overflows".to_string()),
    };

    let claims = Claims {
        user_id,
        exp: expiration,
        name: name.map(|e| e.to_owned()),
        email: email.map(|e| e.to_owned()),
        is_admin,
        workspace_id,
        purpose: purpose.map(|p| p.to_owned()),
        role: role.map(|r| r.to_owned()),
    };

    encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret.as_bytes()),
    )
    .map_err(|e| format!("failed to encode JWT: {e}"))
}

fn jwt_secret() -> Result<String, String> {
    env::var("JWT_SECRET").map_err(|_| "JWT_SECRET is not set".to_string())
}

/// Like `verify_token`, but rejects any token that isn't an access token, so
/// a refresh, verification or invite token can't be used as a session.
/// Tokens issued before purposes existed (no `purpose`) are rejected too.
pub(crate) fn verify_access_token(token: &str) -> Result<Claims, String> {
    let claims = verify_token(token)?;
    match claims.purpose.as_deref() {
        Some(ACCESS_PURPOSE) => Ok(claims),
        _ => Err("token is not an access token".to_string()),
    }
}

pub(crate) fn verify_token(token: &str) -> Result<Claims, String> {
    let secret = jwt_secret()?;
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &Validation::new(Algorithm::HS256),
    )
    .map(|data| data.claims)
    .map_err(|e| e.to_string())
}
