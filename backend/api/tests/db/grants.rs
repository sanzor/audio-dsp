//! Everyone grants (decision 0014): one `can_use` rule on every read path,
//! edits owner-only.

use std::sync::Arc;

use actix_web::dev::Service;
use actix_web::http::StatusCode;
use actix_web::{test, web, App, HttpMessage};
use api::middlewares::jwt::jwt_context::JwtContext;
use api::transforms::data_provider::transforms_data_provider::TransformsDataProvider;
use api::transforms::data_provider::transforms_data_provider_service::PostgresTransformsDataProvider;
use domain::domain_user::UserId;
use sqlx::PgPool;

use crate::fixtures::{
    call, insert_users, publish_req, revoke_everyone_grant, saved_primitive_draft,
    saved_primitive_draft_named, OTHER, OWNER,
};

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn new_draft_gets_an_everyone_grant(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    let (kind, granted_by): (String, i64) = sqlx::query_as(
        "SELECT grantee_kind, granted_by FROM transform_grants WHERE transform_id = $1",
    )
    .bind(id.0)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(kind, "everyone");
    assert_eq!(granted_by, OWNER);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn drafts_are_usable_by_everyone_but_editable_only_by_owner(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    let get = || test::TestRequest::get().uri(&format!("/draft_transforms/{}", id.0));
    let binary = || test::TestRequest::get().uri(&format!("/draft_transforms/{}/binary", id.0));
    let resolve = || {
        test::TestRequest::post()
            .uri("/draft_transforms/resolve")
            .set_json(serde_json::json!({ "ids": [id.0] }))
    };
    let delete = || test::TestRequest::delete().uri(&format!("/draft_transforms/{}", id.0));

    for user in [OWNER, OTHER] {
        assert_eq!(call(&pool, user, get()).await, StatusCode::OK);
        assert_eq!(call(&pool, user, binary()).await, StatusCode::OK);
        assert_eq!(call(&pool, user, resolve()).await, StatusCode::OK);
    }
    assert_eq!(
        call(&pool, OTHER, publish_req(id)).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(call(&pool, OTHER, delete()).await, StatusCode::FORBIDDEN);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn without_a_grant_a_draft_is_owner_only(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    revoke_everyone_grant(&pool, id).await;
    let get = || test::TestRequest::get().uri(&format!("/draft_transforms/{}", id.0));
    let binary = || test::TestRequest::get().uri(&format!("/draft_transforms/{}/binary", id.0));

    assert_eq!(call(&pool, OWNER, get()).await, StatusCode::OK);
    assert_eq!(call(&pool, OTHER, get()).await, StatusCode::FORBIDDEN);
    assert_eq!(call(&pool, OTHER, binary()).await, StatusCode::FORBIDDEN);

    // A direct user grant restores use for that user only.
    sqlx::query(
        "INSERT INTO transform_grants (transform_id, grantee_kind, grantee_user_id, granted_by) VALUES ($1, 'user', $2, $3)",
    )
    .bind(id.0)
    .bind(OTHER)
    .bind(OWNER)
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(call(&pool, OTHER, get()).await, StatusCode::OK);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn creator_list_shows_usable_drafts_and_editor_catalog_only_published(pool: PgPool) {
    insert_users(&pool).await;
    let shared_draft = saved_primitive_draft_named(&pool, OWNER, "Shared").await; // never published
    let private_draft = saved_primitive_draft_named(&pool, OWNER, "Private").await;
    revoke_everyone_grant(&pool, private_draft).await;
    let published = saved_primitive_draft_named(&pool, OWNER, "Published").await;
    assert_eq!(
        call(&pool, OWNER, publish_req(published)).await,
        StatusCode::OK
    );

    let transforms = PostgresTransformsDataProvider::new(pool.clone());
    let creator_list: Vec<i64> = transforms
        .get_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.transform_id.0)
        .collect();
    assert!(creator_list.contains(&shared_draft.0));
    assert!(creator_list.contains(&published.0));
    assert!(!creator_list.contains(&private_draft.0));

    let editor_catalog: Vec<i64> = transforms
        .get_published_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.transform_id.0)
        .collect();
    assert!(editor_catalog.contains(&published.0));
    assert!(!editor_catalog.contains(&shared_draft.0));

    // Revoking the published transform's grant removes it from OTHER's catalog.
    revoke_everyone_grant(&pool, published).await;
    let editor_catalog = transforms
        .get_published_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap();
    assert!(!editor_catalog
        .iter()
        .any(|t| t.transform_id.0 == published.0));
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn editor_transform_reads_require_can_use(pool: PgPool) {
    use api::controllers::transforms_controller;
    use api::transforms::transforms_app_data::TransformsAppData;
    use api::transforms::transforms_provider_service::TransformsProviderService;

    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;
    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);

    let app = test::init_service(
        App::new()
            .app_data(web::Data::new(TransformsAppData {
                transforms_service: Arc::new(TransformsProviderService::new(Arc::new(
                    PostgresTransformsDataProvider::new(pool.clone()),
                ))),
            }))
            .wrap_fn(|req, srv| {
                let user_id = req
                    .headers()
                    .get("x-test-user")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<UserId>().ok());
                if let Some(user_id) = user_id {
                    req.extensions_mut().insert(JwtContext {
                        user_id,
                        is_admin: false,
                    });
                }
                srv.call(req)
            })
            .service(web::scope("/transforms").configure(transforms_controller::init)),
    )
    .await;
    let get = |user: UserId| {
        test::TestRequest::get()
            .uri(&format!("/transforms/{}", id.0))
            .insert_header(("x-test-user", user.to_string()))
            .to_request()
    };
    let binaries = |user: UserId| {
        test::TestRequest::post()
            .uri("/transforms/binaries")
            .insert_header(("x-test-user", user.to_string()))
            .set_json(serde_json::json!({ "ids": [id.0] }))
            .to_request()
    };

    assert_eq!(
        test::call_service(&app, get(OTHER)).await.status(),
        StatusCode::OK
    );
    assert_eq!(
        test::call_service(&app, binaries(OTHER)).await.status(),
        StatusCode::OK
    );

    revoke_everyone_grant(&pool, id).await;
    assert_eq!(
        test::call_service(&app, get(OTHER)).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        test::call_service(&app, binaries(OTHER)).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        test::call_service(&app, get(OWNER)).await.status(),
        StatusCode::OK
    );
}
