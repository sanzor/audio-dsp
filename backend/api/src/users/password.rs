//! Password hashing (Argon2id, random per-password salt, PHC string format).
//!
//! The server owns hashing: clients send the plain password over HTTPS and
//! only the PHC string produced here is ever stored in `users.password_hash`.
//! Hashing is deliberately slow, so callers on async paths run it through
//! `spawn_blocking` (see `hash_password_blocking` / `verify_password_blocking`).

use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use once_cell::sync::Lazy;

use crate::domain::service_error::ServiceError;

/// Verified against when the email is unknown or has no password, so a
/// failed login costs the same time whether or not the account exists.
static DUMMY_HASH: Lazy<Option<String>> = Lazy::new(|| hash_password("dummy-password").ok());

pub fn hash_password(password: &str) -> Result<String, ServiceError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|e| ServiceError::Internal(format!("password hashing failed: {e}")))
}

/// False for a wrong password and for anything that isn't a valid PHC hash
/// (e.g. a legacy plaintext value), so such rows can never log in.
pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    PasswordHash::new(stored_hash)
        .map(|parsed| {
            Argon2::default()
                .verify_password(password.as_bytes(), &parsed)
                .is_ok()
        })
        .unwrap_or(false)
}

/// Burns one verification against a fixed hash; always false.
pub fn verify_against_dummy(password: &str) -> bool {
    if let Some(hash) = DUMMY_HASH.as_deref() {
        let _ = verify_password(password, hash);
    }
    false
}

pub async fn hash_password_blocking(password: String) -> Result<String, ServiceError> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|e| ServiceError::Internal(format!("password hashing task failed: {e}")))?
}

/// `stored_hash = None` (unknown user or no password set) still pays the
/// cost of one verification and returns false.
pub async fn verify_password_blocking(
    password: String,
    stored_hash: Option<String>,
) -> Result<bool, ServiceError> {
    tokio::task::spawn_blocking(move || match stored_hash {
        Some(hash) => verify_password(&password, &hash),
        None => verify_against_dummy(&password),
    })
    .await
    .map_err(|e| ServiceError::Internal(format!("password verification task failed: {e}")))
}

#[cfg(test)]
#[path = "password_tests.rs"]
mod password_tests;
