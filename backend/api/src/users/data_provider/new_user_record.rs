/// What the data layer inserts for a new user: the password is already hashed.
#[derive(Clone, Debug)]
pub struct NewUserRecord {
    pub email: String,
    pub password_hash: String,
    pub full_name: String,
    pub is_active: Option<bool>,
    pub is_verified: Option<bool>,
}
