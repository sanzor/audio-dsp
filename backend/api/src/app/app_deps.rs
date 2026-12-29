use std::sync::Arc;

use actors::audio_player_actor::registry::AudioPlayerRegistry;
use sqlx::PgPool;

use crate::app::app_settings::AppSettings;
use crate::app_data::AppData;
use crate::auth::auth_app_data::AuthAppData;
use crate::auth::auth_provider_service::AuthProviderService;
use crate::auth::email_sender::EmailSender;
use crate::auth::jwt_provider::JwtProvider;
use crate::auth::jwt_provider_service::JwtProviderService;
use crate::auth::mock_email_sender::MockEmailSender;
use crate::graphs::data_provider::graphs_data_provider_service::PostgresGraphsDataProvider;
use crate::graphs::graphs_app_data::GraphsAppData;
use crate::graphs::graphs_provider::GraphsProvider;
use crate::graphs::graphs_provider_service::GraphsProviderService;
use crate::invoices::data_provider::invoices_data_provider_service::InvoicesDataProviderService;
use crate::invoices::invoices_app_data::InvoicesAppData;
use crate::invoices::invoices_provider_service::InvoicesProviderService;
use crate::me::me_app_data::MeAppData;
use crate::me::me_provider_service::MeProviderService;
use crate::memberships::data_provider::memberships_data_provider_service::PostgresMembershipsDataProvider;
use crate::memberships::memberships_app_data::MembershipsAppData;
use crate::memberships::memberships_provider::MembershipsProvider;
use crate::memberships::memberships_provider_service::MembershipsProviderService;
use crate::middlewares::membership::MembershipMiddleware;
use crate::middlewares::permissions_context::permissions_context_middleware::PermissionsContextMiddleware;
use crate::player::player_app_data::PlayerAppData;
use crate::player::player_provider::PlayerProvider;
use crate::player::player_service::PlayerService;
use crate::products::data_provider::products_data_provider_service::ProductsDataProviderService;
use crate::products::products_app_data::ProductsAppData;
use crate::products::products_provider_service::ProductsProviderService;
use crate::purchased_products::data_provider::purchased_products_data_provider_service::PurchasedProductsDataProviderService;
use crate::purchased_products::purchased_products_app_data::PurchasedProductsAppData;
use crate::purchased_products::purchased_products_provider_service::PurchasedProductsProviderService;
use crate::region_sets::data_provider::region_sets_data_provider_service::PostgresRegionSetsDataProvider;
use crate::region_sets::region_sets_app_data::RegionSetsAppData;
use crate::region_sets::region_sets_provider::RegionSetsProvider;
use crate::region_sets::region_sets_provider_service::RegionSetsProviderService;
use crate::regions::data_provider::regions_data_provider_service::PostgresRegionsDataProvider;
use crate::regions::regions_app_data::RegionsAppData;
use crate::regions::regions_provider::RegionsProvider;
use crate::regions::regions_provider_service::RegionsProviderService;
use crate::sources::data_provider::sources_data_provider_service::PostgresSourcesDataProvider;
use crate::sources::multipart_audio_parser::multipart_audio_parser_service::SourceMultipartAudioParserService;
use crate::sources::sources_app_data::SourcesAppData;
use crate::sources::sources_provider::SourcesProvider;
use crate::sources::sources_provider_service::SourcesProviderService;
use crate::sources::storage_provider::source_storage_provider::SourceStorageProvider;
use crate::sources::storage_provider::source_storage_provider_service::SourceStorageProviderService;
use crate::stored_tracks::data_provider::stored_tracks_data_provider_service::PostgresStoredTracksDataProvider;
use crate::stored_tracks::stored_tracks_app_data::StoredTracksAppData;
use crate::subscriptions::data_provider::subscriptions_data_provider_service::SubscriptionsDataProviderService;
use crate::subscriptions::subscriptions_app_data::SubscriptionsAppData;
use crate::subscriptions::subscriptions_provider_service::SubscriptionsProviderService;
use crate::tier_configs::data_provider::tier_configs_data_provider_service::TierConfigsDataProviderService;
use crate::tier_configs::tier_configs_app_data::TierConfigsAppData;
use crate::tier_configs::tier_configs_provider_service::TierConfigsProviderService;
use crate::tracks::data_provider::tracks_data_provider_service::PostgresTracksDataProvider;
use crate::tracks::multipart_audio_parser::multipart_audio_parser_service::MultipartAudioParserService;
use crate::tracks::storage_provider::track_storage_provider::TrackStorageProvider;
use crate::tracks::storage_provider::track_storage_provider_service::TrackStorageProviderService;
use crate::tracks::tracks_app_data::TracksAppData;
use crate::tracks::tracks_provider::TracksProvider;
use crate::tracks::tracks_provider_service::TracksProviderService;
use crate::transform_drafts::data_provider::transform_drafts_data_provider::TransformDraftsDataProvider;
use crate::transform_drafts::data_provider::transform_drafts_data_provider_service::PostgresTransformDraftsDataProvider;
use crate::transform_drafts::processor::processor::Processor;
use crate::transform_drafts::transform_drafts_app_data::TransformDraftsAppData;
use crate::transform_drafts::transform_drafts_provider_service::TransformDraftsProviderService;
use crate::transforms::data_provider::transforms_data_provider::TransformsDataProvider;
use crate::transforms::data_provider::transforms_data_provider_service::PostgresTransformsDataProvider;
use crate::transforms::transforms_app_data::TransformsAppData;
use crate::transforms::transforms_provider_service::TransformsProviderService;
use crate::usage::data_provider::usage_data_provider_service::UsageDataProviderService;
use crate::usage::usage_app_data::UsageAppData;
use crate::usage::usage_provider_service::UsageProviderService;
use crate::users::data_provider::user_data_provider_service::UserDataProviderService;
use crate::users::user_provider::UserProvider;
use crate::users::user_provider_service::UserProviderService;
use crate::users::users_app_data::UsersAppData;
use crate::workspace::data_provider::workspace_data_provider_service::PostgresWorkspaceDataProvider;
use crate::workspace::workspace_app_data::WorkspaceAppData;
use crate::workspace::workspace_provider_service::WorkspaceProviderService;
use crate::workspaces::data_provider::workspaces_data_provider_service::PostgresWorkspacesDataProvider;
use crate::workspaces::workspaces_app_data::WorkspacesAppData;
use crate::workspaces::workspaces_provider::WorkspacesProvider;
use crate::workspaces::workspaces_provider_service::WorkspacesProviderService;

/// Every `app_data` struct the routes read, plus the middlewares that need
/// services. Providers hold a pool clone, so building this is cheap.
#[derive(Clone)]
pub struct AppDeps {
    pub upload_limit_bytes: usize,
    pub app_data: AppData,
    pub auth_app_data: AuthAppData,
    pub me_app_data: MeAppData,
    pub tracks_app_data: TracksAppData,
    pub sources_app_data: SourcesAppData,
    pub regions_app_data: RegionsAppData,
    pub region_sets_app_data: RegionSetsAppData,
    pub player_app_data: PlayerAppData,
    pub workspaces_app_data: WorkspacesAppData,
    pub users_app_data: UsersAppData,
    pub graphs_app_data: GraphsAppData,
    pub memberships_app_data: MembershipsAppData,
    pub invoices_app_data: InvoicesAppData,
    pub products_app_data: ProductsAppData,
    pub tier_configs_app_data: TierConfigsAppData,
    pub subscriptions_app_data: SubscriptionsAppData,
    pub purchased_products_app_data: PurchasedProductsAppData,
    pub usage_app_data: UsageAppData,
    pub transforms_app_data: TransformsAppData,
    pub transform_drafts_app_data: TransformDraftsAppData,
    pub stored_tracks_app_data: StoredTracksAppData,
    pub workspace_app_data: WorkspaceAppData,
    pub membership_middleware: MembershipMiddleware,
    pub users_permissions_middleware: PermissionsContextMiddleware,
}

impl AppDeps {
    pub fn build(pool: PgPool, settings: AppSettings) -> Self {
        let upload_limit_bytes = settings.upload_limit_bytes;

        let user_provider: Arc<dyn UserProvider> = Arc::new(UserProviderService::new(Arc::new(
            UserDataProviderService::new(pool.clone()),
        )));

        let track_storage_service = Arc::new(TrackStorageProviderService::new(Arc::new(
            PostgresStoredTracksDataProvider::new(pool.clone()),
        )));
        let tracks_service = Arc::new(TracksProviderService::new(
            Arc::new(PostgresTracksDataProvider::new(pool.clone())),
            Arc::clone(&track_storage_service) as Arc<dyn TrackStorageProvider>,
        ));
        let sources_service = Arc::new(SourcesProviderService::new(
            Arc::new(PostgresSourcesDataProvider::new(pool.clone())),
            Arc::new(SourceStorageProviderService::new(pool.clone()))
                as Arc<dyn SourceStorageProvider>,
        ));
        let player_service = Arc::new(PlayerService::new(
            Arc::new(AudioPlayerRegistry::new()),
            Arc::clone(&tracks_service) as Arc<dyn TracksProvider>,
        ));
        let region_sets_service = Arc::new(RegionSetsProviderService::new(Arc::new(
            PostgresRegionSetsDataProvider::new(pool.clone()),
        )));
        let regions_service = Arc::new(RegionsProviderService::new(Arc::new(
            PostgresRegionsDataProvider::new(pool.clone()),
        )));
        let graphs_service = Arc::new(GraphsProviderService::new(Arc::new(
            PostgresGraphsDataProvider::new(pool.clone()),
        )));
        let workspaces_service: Arc<dyn WorkspacesProvider> =
            Arc::new(WorkspacesProviderService::new(Arc::new(
                PostgresWorkspacesDataProvider::new(pool.clone()),
            )));
        let memberships_service: Arc<dyn MembershipsProvider> =
            Arc::new(MembershipsProviderService::new(Arc::new(
                PostgresMembershipsDataProvider::new(pool.clone()),
            )));

        let jwt_provider = Arc::new(JwtProviderService);
        let email_sender = Arc::new(MockEmailSender);
        let auth_provider = Arc::new(AuthProviderService::new(
            Arc::clone(&user_provider),
            Arc::clone(&memberships_service),
            Arc::clone(&jwt_provider) as Arc<dyn JwtProvider>,
            Arc::clone(&email_sender) as Arc<dyn EmailSender>,
        ));

        let auth_app_data = AuthAppData {
            auth_provider,
            jwt_provider: Arc::clone(&jwt_provider) as Arc<dyn JwtProvider>,
        };
        let me_app_data = MeAppData {
            me_data_provider: Arc::new(MeProviderService::new(
                Arc::clone(&user_provider),
                Arc::clone(&memberships_service),
                Arc::clone(&workspaces_service),
            )),
        };
        let app_data = AppData {
            workspaces_service: Arc::clone(&workspaces_service),
            memberships_service: Arc::clone(&memberships_service),
        };
        let tracks_app_data = TracksAppData {
            tracks_service: Arc::clone(&tracks_service) as Arc<dyn TracksProvider>,
            multipart_parser: Arc::new(MultipartAudioParserService {
                max_bytes: upload_limit_bytes,
            }),
        };
        let sources_app_data = SourcesAppData {
            sources_service: Arc::clone(&sources_service) as Arc<dyn SourcesProvider>,
            multipart_parser: Arc::new(SourceMultipartAudioParserService {
                max_bytes: upload_limit_bytes,
            }),
        };
        let regions_app_data = RegionsAppData {
            regions_service: Arc::clone(&regions_service) as Arc<dyn RegionsProvider>,
        };
        let region_sets_app_data = RegionSetsAppData {
            region_sets_service: Arc::clone(&region_sets_service) as Arc<dyn RegionSetsProvider>,
        };
        let player_app_data = PlayerAppData {
            player_service: Arc::clone(&player_service) as Arc<dyn PlayerProvider>,
        };
        let workspaces_app_data = WorkspacesAppData {
            workspaces_service: Arc::clone(&workspaces_service),
            memberships_service: Arc::clone(&memberships_service),
        };
        let users_app_data = UsersAppData {
            user_provider: Arc::clone(&user_provider),
        };
        let graphs_app_data = GraphsAppData {
            graphs_service: Arc::clone(&graphs_service) as Arc<dyn GraphsProvider>,
        };
        let memberships_app_data = MembershipsAppData {
            memberships_service: Arc::clone(&memberships_service),
        };
        let invoices_app_data = InvoicesAppData {
            invoices_provider: Arc::new(InvoicesProviderService::new(Arc::new(
                InvoicesDataProviderService::new(pool.clone()),
            ))),
        };
        let products_app_data = ProductsAppData {
            products_provider: Arc::new(ProductsProviderService::new(Arc::new(
                ProductsDataProviderService::new(pool.clone()),
            ))),
        };
        let tier_configs_app_data = TierConfigsAppData {
            tier_configs_provider: Arc::new(TierConfigsProviderService::new(Arc::new(
                TierConfigsDataProviderService::new(pool.clone()),
            ))),
        };
        let subscriptions_app_data = SubscriptionsAppData {
            subscriptions_provider: Arc::new(SubscriptionsProviderService::new(Arc::new(
                SubscriptionsDataProviderService::new(pool.clone()),
            ))),
        };
        let purchased_products_app_data = PurchasedProductsAppData {
            purchased_products_provider: Arc::new(PurchasedProductsProviderService::new(Arc::new(
                PurchasedProductsDataProviderService::new(pool.clone()),
            ))),
        };
        let usage_app_data = UsageAppData {
            usage_provider: Arc::new(UsageProviderService::new(Arc::new(
                UsageDataProviderService::new(pool.clone()),
            ))),
        };

        let transforms_data_provider: Arc<dyn TransformsDataProvider> =
            Arc::new(PostgresTransformsDataProvider::new(pool.clone()));
        let transform_drafts_data_provider: Arc<dyn TransformDraftsDataProvider> =
            Arc::new(PostgresTransformDraftsDataProvider::new(pool.clone()));
        let transforms_app_data = TransformsAppData {
            transforms_service: Arc::new(TransformsProviderService::new(Arc::clone(
                &transforms_data_provider,
            ))),
        };

        // Processor is used synchronously by TransformDraftsProviderService for
        // both check_source (a fast `cargo check`) and save_primitive_draft (a
        // full `cargo build --release`, run inline on the Save hot path).
        let processor = Processor::new(settings.build_job_config, settings.metadata_fuel_limit);
        let transform_drafts_app_data = TransformDraftsAppData {
            transform_drafts_service: Arc::new(TransformDraftsProviderService::new(
                Arc::clone(&transform_drafts_data_provider),
                processor,
            )),
        };

        let stored_tracks_app_data = StoredTracksAppData {
            tracks_service: Arc::clone(&tracks_service) as Arc<dyn TracksProvider>,
        };
        let workspace_app_data = WorkspaceAppData {
            workspace_service: Arc::new(WorkspaceProviderService::new(Arc::new(
                PostgresWorkspaceDataProvider::new(pool.clone()),
            ))),
        };

        let membership_middleware = MembershipMiddleware {
            memberships: Arc::clone(&memberships_service),
        };
        let users_permissions_middleware = PermissionsContextMiddleware::super_admin_users();

        Self {
            upload_limit_bytes,
            app_data,
            auth_app_data,
            me_app_data,
            tracks_app_data,
            sources_app_data,
            regions_app_data,
            region_sets_app_data,
            player_app_data,
            workspaces_app_data,
            users_app_data,
            graphs_app_data,
            memberships_app_data,
            invoices_app_data,
            products_app_data,
            tier_configs_app_data,
            subscriptions_app_data,
            purchased_products_app_data,
            usage_app_data,
            transforms_app_data,
            transform_drafts_app_data,
            stored_tracks_app_data,
            workspace_app_data,
            membership_middleware,
            users_permissions_middleware,
        }
    }
}
