use actix_web::HttpResponse;
use domain::db::TransformId;

use crate::{
    middlewares::jwt::jwt_context::JwtContext, transforms::transforms_app_data::TransformsAppData,
};

/// Only the owner (or a SuperAdmin) may ever mutate a transform's draft —
/// editing never has a tiered/shared mode, unlike read access below.
pub async fn require_owner(
    app: &TransformsAppData,
    transform_id: TransformId,
    jwt: &JwtContext,
) -> Result<(), HttpResponse> {
    if jwt.is_admin {
        return Ok(());
    }

    match app
        .transforms_service
        .get_transform_owner(transform_id)
        .await
    {
        Ok(owner_id) if owner_id == domain::domain_user::UserId::from(jwt.user_id) => Ok(()),
        Ok(_) => Err(HttpResponse::Forbidden().body("not the transform owner")),
        Err(crate::domain::service_error::ServiceError::NotFound) => {
            Err(HttpResponse::NotFound().body("not found"))
        }
        Err(_) => {
            Err(HttpResponse::InternalServerError().body("failed to resolve transform owner"))
        }
    }
}

/// The alpha catalog is global: every authenticated user may read published
/// transforms. Draft ownership remains a separate mutation concern.
pub async fn require_access(
    app: &TransformsAppData,
    transform_id: TransformId,
    _jwt: &JwtContext,
) -> Result<(), HttpResponse> {
    match app.transforms_service.get_transform(transform_id).await {
        Ok(_) => Ok(()),
        Err(crate::domain::service_error::ServiceError::NotFound) => {
            Err(HttpResponse::NotFound().body("not found"))
        }
        Err(_) => Err(HttpResponse::InternalServerError().body("failed to resolve transform")),
    }
}
