use std::sync::Arc;

use async_trait::async_trait;
use domain::domain_user::UserId;
use tracing::info;

use crate::domain::service_error::ServiceError;
use crate::users::{
    create_user_params::CreateUserParams,
    create_user_result::CreateUserResult,
    data_provider::{
        new_user_record::NewUserRecord, user_data_provider::UserDataProvider,
        user_record_changes::UserRecordChanges,
    },
    password::{hash_password_blocking, verify_password_blocking},
    update_user_params::UpdateUserParams,
    update_user_result::UpdateUserResult,
    user_provider::UserProvider,
    user_result::UserResult,
};

pub struct UserProviderService {
    data_provider: Arc<dyn UserDataProvider>,
}

impl UserProviderService {
    pub fn new(data_provider: Arc<dyn UserDataProvider>) -> Self {
        Self { data_provider }
    }
}

#[async_trait]
impl UserProvider for UserProviderService {
    async fn create_user(
        &self,
        params: CreateUserParams,
    ) -> Result<CreateUserResult, ServiceError> {
        info!(email = %params.email, "create user requested");
        let password_hash = hash_password_blocking(params.password).await?;
        let record = self
            .data_provider
            .create_user(NewUserRecord {
                email: params.email,
                password_hash,
                full_name: params.full_name,
                is_active: params.is_active,
                is_verified: params.is_verified,
            })
            .await?;
        Ok(CreateUserResult {
            user: UserResult::from(record),
        })
    }

    async fn update_user(
        &self,
        user_id: UserId,
        params: UpdateUserParams,
    ) -> Result<Option<UpdateUserResult>, ServiceError> {
        info!(user_id, "update user requested");
        let password_hash = match params.password {
            Some(password) => Some(hash_password_blocking(password).await?),
            None => None,
        };
        let record = self
            .data_provider
            .update_user(
                user_id,
                UserRecordChanges {
                    email: params.email,
                    password_hash,
                    full_name: params.full_name,
                    is_active: params.is_active,
                    is_verified: params.is_verified,
                },
            )
            .await?;
        Ok(record.map(|user| UpdateUserResult {
            user: UserResult::from(user),
        }))
    }

    async fn delete_user(&self, user_id: UserId) -> Result<bool, ServiceError> {
        info!(user_id, "delete user requested");
        Ok(self.data_provider.delete_user(user_id).await?)
    }

    async fn get_user(&self, user_id: UserId) -> Result<Option<UserResult>, ServiceError> {
        info!(user_id, "get user requested");
        let record = self.data_provider.get_user(user_id).await?;
        Ok(record.map(UserResult::from))
    }

    async fn get_user_by_email(&self, email: &str) -> Result<Option<UserResult>, ServiceError> {
        info!(email = %email, "get user by email requested");
        let record = self
            .data_provider
            .get_user_by_email(email.to_string())
            .await?;
        Ok(record.map(UserResult::from))
    }

    async fn verify_credentials(
        &self,
        email: &str,
        password: &str,
    ) -> Result<Option<UserResult>, ServiceError> {
        info!(email = %email, "verify credentials requested");
        let record = self
            .data_provider
            .get_credentials_by_email(email.to_string())
            .await?;
        let stored_hash = record.as_ref().and_then(|r| r.password_hash.clone());
        let password_ok = verify_password_blocking(password.to_string(), stored_hash).await?;
        Ok(record
            .filter(|r| password_ok && r.is_active)
            .map(|r| UserResult {
                id: r.id,
                email: r.email,
                full_name: r.full_name,
                is_active: r.is_active,
                is_verified: r.is_verified,
            }))
    }

    async fn get_all_users(&self) -> Result<Vec<UserResult>, ServiceError> {
        info!("get all users requested");
        let records = self.data_provider.get_all_users().await?;
        Ok(records.into_iter().map(UserResult::from).collect())
    }
}
