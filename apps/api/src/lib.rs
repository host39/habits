//! HTTP adapter: builds the axum app from its dependencies.
//!
//! `src/bin/server.rs` gets its dependencies from [`helpers::bootstrap::ApiContext::create`], the
//! composition root. Route handlers never wire services themselves.

pub mod config;
pub mod helpers;
pub mod routes;

use std::sync::Arc;

use axum::Router;
use axum::extract::{Request, State};
use axum::http::HeaderValue;
use axum::middleware::{Next, from_fn, from_fn_with_state};
use axum::response::Response;
use habits_core::records::Records;
use habits_database::DbPool;
use habits_database::repositories::records::PostgresRecords;
use habits_middleware::auth::account_origin;
use habits_middleware::{
    AccountVaults, CorsOptions, HttpError, RsAuth, catch_panics, cors, deadline,
    method_not_allowed, not_found, request_id, request_logger, security_headers,
};

pub use crate::config::{AppConfig, AppState};

pub struct AppDependencies {
    pub config: AppConfig,
    pub db: DbPool,
    pub auth: RsAuth,
}

pub fn create_app(dependencies: AppDependencies) -> Router {
    let AppDependencies { config, db, auth } = dependencies;
    let origin = HeaderValue::from_str(auth.config().public_url()).expect("validated public URL");
    let cors_options = CorsOptions {
        allow_localhost: config.environment.is_local(),
        allowed_origins: config.cors_allowed_origins.clone(),
    };
    let postgres_records = Arc::new(PostgresRecords::new(db.clone()));
    let state = AppState {
        config: Arc::new(config),
        records: Records::new(
            postgres_records.clone(),
            Arc::new(AccountVaults::new(auth.clone())),
        ),
        db,
        postgres_records,
        auth: auth.clone(),
        tool_slot: Arc::new(tokio::sync::Mutex::new(())),
    };

    let (router, openapi) = routes::router(&auth).split_for_parts();
    let router = router.route_layer(from_fn_with_state(state.db.clone(), database_capacity));

    let router = if let Some(root) = &state.config.web_root {
        router.merge(routes::web::router(std::path::Path::new(root)))
    } else {
        router
    };
    #[cfg(feature = "docs")]
    let router = if state.config.environment.is_local() {
        router.merge(routes::docs::router(openapi))
    } else {
        router
    };
    #[cfg(not(feature = "docs"))]
    drop(openapi);

    // `layer` wraps everything added before it, so the last layer is the outermost.
    router
        .method_not_allowed_fallback(method_not_allowed)
        .fallback(not_found)
        .layer(from_fn(deadline))
        .layer(catch_panics())
        .layer(from_fn(request_logger))
        .layer(from_fn(request_id))
        .layer(from_fn_with_state(origin, account_origin))
        .layer(from_fn(security_headers))
        .layer(cors(cors_options))
        .with_state(state)
}

async fn database_capacity(
    State(pool): State<DbPool>,
    request: Request,
    next: Next,
) -> Result<Response, HttpError> {
    let path = request.uri().path();
    if path.starts_with("/api/") && path != "/api/oauth/register" {
        habits_database::client::wait_for_capacity(&pool).await?;
    }
    Ok(next.run(request).await)
}
