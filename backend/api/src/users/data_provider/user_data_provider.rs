use async_trait::async_trait;
use domain::domain_user::UserId;

use crate::{
    domain::{
        data_error::DataError,
        db::{db_user::DbUser, db_user_credentials::DbUserCredentials},
    },
    users::data_provider::{
        new_user_record::NewUserRecord, user_record_changes::UserRecordChanges,
    },
};

#[async_trait]
pub trait UserDataProvider: Send + Sync {
    async fn create_user(&self, record: NewUserRecord) -> Result<DbUser, DataError>;
    async fn update_user(
        &self,
        user_id: UserId,
        changes: UserRecordChanges,
    ) -> Result<Option<DbUser>, DataError>;
    async fn delete_user(&self, user_id: UserId) -> Result<bool, DataError>;
    async fn get_user(&self, user_id: UserId) -> Result<Option<DbUser>, DataError>;
    async fn get_user_by_email(&self, email: String) -> Result<Option<DbUser>, DataError>;
    /// The only query that returns `password_hash`; used by login.
    async fn get_credentials_by_email(
        &self,
        email: String,
    ) -> Result<Option<DbUserCredentials>, DataError>;
    async fn get_all_users(&self) -> Result<Vec<DbUser>, DataError>;
}
