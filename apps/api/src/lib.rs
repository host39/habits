//! HTTP adapter: builds the axum app from its dependencies.
//!
//! Entrypoints live in `src/bin/` (`server` by default, `lambda` behind the `lambda` feature) and
//! get their dependencies from [`helpers::bootstrap::ApiContext::create`], the composition root.
//! Route handlers never wire services themselves.

pub mod config;
pub mod helpers;
pub mod routes;

use std::sync::Arc;

use axum::Router;
use axum::middleware::from_fn;
use habits_core::records::Records;
use habits_database::DbPool;
use habits_database::repositories::records::PostgresRecords;
use habits_middleware::{
    CorsOptions, RsAuth, cors, deadline, not_found, request_id, request_logger, security_headers,
};

pub use crate::config::{AppConfig, AppState};

pub struct AppDependencies {
    pub config: AppConfig,
    pub db: DbPool,
    pub auth: RsAuth,
}

pub fn create_app(dependencies: AppDependencies) -> Router {
    let AppDependencies { config, db, auth } = dependencies;
    let cors_options = CorsOptions {
        allow_localhost: config.environment.is_local(),
        allowed_origins: config.cors_allowed_origins.clone(),
    };
    let state = AppState {
        config: Arc::new(config),
        records: Records::new(Arc::new(PostgresRecords::new(db.clone()))),
        db,
    };

    let (router, openapi) = routes::router(&auth).split_for_parts();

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
        .fallback(not_found)
        .layer(from_fn(deadline))
        .layer(from_fn(request_logger))
        .layer(from_fn(request_id))
        .layer(from_fn(security_headers))
        .layer(cors(cors_options))
        .with_state(state)
}
