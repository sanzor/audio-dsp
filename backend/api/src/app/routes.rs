use actix_web::web;

use crate::app::app_deps::AppDeps;
use crate::controllers;
use crate::controllers::ws_controller;
use crate::middlewares::jwt::JwtAuthMiddleware;

/// Registers every `app_data` item and every route scope with its auth
/// middleware. Mounted by `main.rs` and by the integration tests, so a route
/// registered outside its auth scope fails a test instead of shipping.
pub fn configure(cfg: &mut web::ServiceConfig, deps: &AppDeps) {
    let jwt_middleware = JwtAuthMiddleware;

    cfg.app_data(web::PayloadConfig::new(deps.upload_limit_bytes))
        .app_data(web::Data::new(deps.app_data.clone()))
        .app_data(web::Data::new(deps.auth_app_data.clone()))
        .app_data(web::Data::new(deps.me_app_data.clone()))
        .app_data(web::Data::new(deps.tracks_app_data.clone()))
        .app_data(web::Data::new(deps.sources_app_data.clone()))
        .app_data(web::Data::new(deps.regions_app_data.clone()))
        .app_data(web::Data::new(deps.region_sets_app_data.clone()))
        .app_data(web::Data::new(deps.player_app_data.clone()))
        .app_data(web::Data::new(deps.workspaces_app_data.clone()))
        .app_data(web::Data::new(deps.users_app_data.clone()))
        .app_data(web::Data::new(deps.graphs_app_data.clone()))
        .app_data(web::Data::new(deps.memberships_app_data.clone()))
        .app_data(web::Data::new(deps.invoices_app_data.clone()))
        .app_data(web::Data::new(deps.products_app_data.clone()))
        .app_data(web::Data::new(deps.tier_configs_app_data.clone()))
        .app_data(web::Data::new(deps.subscriptions_app_data.clone()))
        .app_data(web::Data::new(deps.purchased_products_app_data.clone()))
        .app_data(web::Data::new(deps.usage_app_data.clone()))
        .app_data(web::Data::new(deps.transforms_app_data.clone()))
        .app_data(web::Data::new(deps.transform_drafts_app_data.clone()))
        .app_data(web::Data::new(deps.stored_tracks_app_data.clone()))
        .app_data(web::Data::new(deps.workspace_app_data.clone()))
        .configure(controllers::openapi_controller::init)
        .service(web::scope("/auth").configure(controllers::auth_controller::init))
        .service(
            web::scope("/v1/me")
                .wrap(jwt_middleware.clone())
                .configure(controllers::me_controller::init),
        )
        .service(
            web::scope("/users")
                .wrap(deps.users_permissions_middleware.clone())
                .wrap(jwt_middleware.clone())
                .configure(controllers::user_controller::init),
        )
        .service(
            // Sources are the user's own Creator test inputs (0017): no workspace.
            web::scope("/sources")
                .wrap(jwt_middleware.clone())
                .configure(controllers::sources_controller::init),
        )
        .service(
            web::scope("/v1/workspaces")
                .wrap(jwt_middleware.clone())
                .service(
                    // Membership wraps this scope, not /v1/workspaces: a scope's
                    // middleware only sees path params matched by then, so here
                    // {workspace_id} is known and authorizes the request. Wrapped
                    // any higher, the role came from the X-Project-Id header and
                    // the handler acted on the path's workspace (S3).
                    web::scope("/{workspace_id}")
                        .wrap(deps.membership_middleware.clone())
                        .configure(controllers::workspace_controller::init)
                        .configure(controllers::workspace_tracks_controller::init)
                        .service(
                            web::scope("/tracks")
                                .configure(controllers::tracks_crud_controller::init),
                        )
                        .service(
                            web::scope("/regions").configure(controllers::regions_controller::init),
                        )
                        .service(
                            web::scope("/region-sets")
                                .configure(controllers::region_set_controller::init),
                        )
                        .service(
                            web::scope("/graphs").configure(controllers::graph_controller::init),
                        )
                        .service(
                            web::scope("/stored-tracks")
                                .configure(controllers::track_payload_controller::init),
                        )
                        .service(
                            web::scope("/player").configure(controllers::player_controller::init),
                        )
                        .service(web::scope("/ws").configure(ws_controller::init)),
                ),
        )
        .service(
            web::scope("/v1/invoices")
                .wrap(jwt_middleware.clone())
                .configure(controllers::invoices_controller::init),
        )
        .service(web::scope("/v1/products").configure(controllers::products_controller::init))
        .service(
            web::scope("/v1/tier-configs").configure(controllers::tier_configs_controller::init),
        )
        .service(
            web::scope("/v1/subscriptions")
                .wrap(jwt_middleware.clone())
                .configure(controllers::subscriptions_controller::init),
        )
        .service(
            web::scope("/v1/purchased-products")
                .wrap(jwt_middleware.clone())
                .configure(controllers::purchased_products_controller::init),
        )
        .service(
            web::scope("/v1/usage")
                .wrap(jwt_middleware.clone())
                .configure(controllers::usage_controller::init),
        )
        .service(
            web::scope("/transforms")
                .wrap(jwt_middleware.clone())
                .configure(controllers::transforms_controller::init),
        )
        .service(
            web::scope("/draft_transforms")
                .wrap(jwt_middleware)
                .configure(controllers::transform_drafts_controller::init),
        );
}
