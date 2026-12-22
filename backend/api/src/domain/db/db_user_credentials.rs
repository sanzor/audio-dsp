use sqlx::FromRow;

pub use domain::domain_user::UserId;

/// A user row plus its stored password hash. Only the login path reads this;
/// every other user query uses `DbUser`, which never carries the hash.
#[derive(Clone, FromRow)]
pub struct DbUserCredentials {
    pub id: UserId,
    pub email: String,
    pub full_name: String,
    pub is_active: bool,
    pub is_verified: bool,
    pub password_hash: Option<String>,
}
