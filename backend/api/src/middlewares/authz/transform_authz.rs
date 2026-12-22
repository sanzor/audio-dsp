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

/// Decision 0014's `can_use` gate for reads: owner, SuperAdmin, or a grant
/// (everyone / the caller / a workspace the caller is in). 404 when the
/// transform doesn't exist, 403 when it exists but isn't usable. Callers that
/// serve published state still 404 a never-published transform afterwards.
pub async fn require_access(
    app: &TransformsAppData,
    transform_id: TransformId,
    jwt: &JwtContext,
) -> Result<(), HttpResponse> {
    if jwt.is_admin {
        return Ok(());
    }

    match app
        .transforms_service
        .can_use_transform(domain::domain_user::UserId::from(jwt.user_id), transform_id)
        .await
    {
        Ok(true) => Ok(()),
        Ok(false) => match app
            .transforms_service
            .get_transform_owner(transform_id)
            .await
        {
            Ok(_) => Err(HttpResponse::Forbidden().body("access denied to this transform")),
            Err(crate::domain::service_error::ServiceError::NotFound) => {
                Err(HttpResponse::NotFound().body("not found"))
            }
            Err(_) => Err(HttpResponse::InternalServerError().body("failed to resolve transform")),
        },
        Err(_) => {
            Err(HttpResponse::InternalServerError().body("failed to resolve transform access"))
        }
    }
}
