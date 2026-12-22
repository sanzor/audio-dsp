//! Creator publishing (decision 0013): owners publish, others can't.

use actix_web::http::StatusCode;
use api::transforms::data_provider::transforms_data_provider::TransformsDataProvider;
use api::transforms::data_provider::transforms_data_provider_service::PostgresTransformsDataProvider;
use sqlx::PgPool;

use crate::fixtures::{call, insert_users, publish_req, saved_primitive_draft, OTHER, OWNER};

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn owner_can_publish_and_it_reaches_the_shared_catalog(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    assert_eq!(call(&pool, OWNER, publish_req(id)).await, StatusCode::OK);

    // The editor catalog lists it for any user, not just the owner.
    let catalog = PostgresTransformsDataProvider::new(pool.clone())
        .get_published_transforms_for_workspace_and_user(OTHER, 0)
        .await
        .unwrap();
    assert!(catalog.iter().any(|t| t.transform_id.0 == id.0));

    let granted_to_everyone: bool =
        sqlx::query_scalar("SELECT is_default FROM transform WHERE transform_id = $1")
            .bind(id.0)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(granted_to_everyone);
}

#[sqlx::test(migrations = "../../database/audio_db/migrations")]
#[ignore = "needs DATABASE_URL; run via `just db-tests`"]
async fn non_owner_cannot_publish(pool: PgPool) {
    insert_users(&pool).await;
    let id = saved_primitive_draft(&pool).await;

    assert_eq!(
        call(&pool, OTHER, publish_req(id)).await,
        StatusCode::FORBIDDEN
    );
}
