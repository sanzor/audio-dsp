use std::{
    collections::HashSet,
    future::{ready, Ready},
    rc::Rc,
};

use actix_web::{
    body::{EitherBody, MessageBody},
    dev::{forward_ready, Service, ServiceRequest, ServiceResponse, Transform},
    Error, HttpMessage,
};
use futures_util::future::LocalBoxFuture;

use super::permissions_context::PermissionsContext;
use crate::middlewares::jwt::jwt_context::JwtContext;

/// Grants `permissions` to super admins only (`JwtContext.is_admin`); every
/// other caller gets an empty set, so handlers' `perms.permissions.contains(..)` checks return
/// 403. Must run after `JwtAuthMiddleware` (wrap it *before* the JWT
/// middleware in actix's builder order); without a `JwtContext` it answers 401.
#[derive(Clone)]
pub struct PermissionsContextMiddleware {
    pub permissions: HashSet<String>,
}

impl PermissionsContextMiddleware {
    /// The `/users` admin API: create, read, update, delete any user.
    pub fn super_admin_users() -> Self {
        Self {
            permissions: HashSet::from([
                "users:create".to_string(),
                "users:read".to_string(),
                "users:update".to_string(),
                "users:delete".to_string(),
            ]),
        }
    }
}

impl<S, B> Transform<S, ServiceRequest> for PermissionsContextMiddleware
where
    S: Service<ServiceRequest, Response = ServiceResponse<B>, Error = Error> + 'static,
    S::Future: 'static,
    B: MessageBody + 'static,
{
    type Response = ServiceResponse<EitherBody<B>>;
    type Error = Error;
    type InitError = ();
    type Transform = PermissionsContextMiddlewareService<S>;
    type Future = Ready<Result<Self::Transform, Self::InitError>>;

    fn new_transform(&self, service: S) -> Self::Future {
        ready(Ok(PermissionsContextMiddlewareService {
            service: Rc::new(service),
            permissions: self.permissions.clone(),
        }))
    }
}

pub struct PermissionsContextMiddlewareService<S> {
    service: Rc<S>,
    permissions: HashSet<String>,
}

impl<S, B> Service<ServiceRequest> for PermissionsContextMiddlewareService<S>
where
    S: Service<ServiceRequest, Response = ServiceResponse<B>, Error = Error> + 'static,
    S::Future: 'static,
    B: MessageBody + 'static,
{
    type Response = ServiceResponse<EitherBody<B>>;
    type Error = Error;
    type Future = LocalBoxFuture<'static, Result<Self::Response, Self::Error>>;

    forward_ready!(service);

    fn call(&self, req: ServiceRequest) -> Self::Future {
        if req.method() == actix_web::http::Method::OPTIONS {
            let fut = self.service.call(req);
            return Box::pin(async move { fut.await.map(|res| res.map_into_left_body()) });
        }

        let jwt_is_admin = req.extensions().get::<JwtContext>().map(|ctx| ctx.is_admin);
        let is_admin = match jwt_is_admin {
            Some(is_admin) => is_admin,
            None => {
                let res =
                    req.into_response(actix_web::HttpResponse::Unauthorized().body("Unauthorized"));
                return Box::pin(async move { Ok(res.map_into_right_body()) });
            }
        };

        let permissions = if is_admin {
            self.permissions.clone()
        } else {
            HashSet::new()
        };
        req.extensions_mut()
            .insert(PermissionsContext { permissions });
        let fut = self.service.call(req);
        Box::pin(async move { fut.await.map(|res| res.map_into_left_body()) })
    }
}
