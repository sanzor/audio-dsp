/// What the data layer updates on a user; `None` leaves a column unchanged.
/// The password, if any, is already hashed.
#[derive(Clone, Debug)]
pub struct UserRecordChanges {
    pub email: Option<String>,
    pub password_hash: Option<String>,
    pub full_name: Option<String>,
    pub is_active: Option<bool>,
    pub is_verified: Option<bool>,
}
