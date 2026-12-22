#[derive(Clone, Debug)]
pub struct RegisterUserParams {
    pub email: String,
    pub password: String,
    pub name: String,
}
