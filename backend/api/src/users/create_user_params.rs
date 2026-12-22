/// `password` is the plain password; `UserProvider` hashes it before storing.
#[derive(Clone, Debug)]
pub struct CreateUserParams {
    pub email: String,
    pub password: String,
    pub full_name: String,
    pub is_active: Option<bool>,
    pub is_verified: Option<bool>,
}
