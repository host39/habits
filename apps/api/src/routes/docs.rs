//! OpenAPI document (`/doc`): compiled with the `docs` feature and mounted only in `local`. See
//! `docs/openapi.md`.

use std::sync::Arc;

use axum::routing::get;
use axum::{Json, Router};
use utoipa::openapi::OpenApi as OpenApiDocument;

use crate::config::AppState;

pub fn router(openapi: OpenApiDocument) -> Router<AppState> {
    let openapi = Arc::new(openapi);
    Router::new().route(
        "/doc",
        get(move || {
            let openapi = Arc::clone(&openapi);
            async move { Json(openapi) }
        }),
    )
}

#[cfg(test)]
mod tests {
    use axum::http::StatusCode;
    use habits_core::Environment;

    use crate::helpers::testing::{app, app_with, config, get};

    #[tokio::test]
    async fn serves_the_openapi_document() {
        let response = get(app().await, "/doc").await;
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body["info"]["title"], "Habits API");
        assert_eq!(
            response.body["info"]["license"]["name"],
            "PolyForm-Noncommercial-1.0.0"
        );
        assert!(response.body["paths"]["/health/ready"].is_object());
        let paths = &response.body["paths"];
        assert!(paths["/api/auth/setup"]["get"].is_object());
        assert!(paths["/api/auth/opaque/login/start"]["post"].is_object());
        assert!(paths["/api/admin/users"]["get"].is_object());
        assert!(paths.get("/api/auth/vault").is_none());
        assert!(response.body["components"]["securitySchemes"]["bearerAuth"].is_object());
        assert!(response.body["components"]["schemas"]["ErrorResponse"].is_object());
    }

    #[tokio::test]
    async fn stays_closed_outside_local() {
        for environment in [
            Environment::Development,
            Environment::Staging,
            Environment::Production,
        ] {
            let mut config = config();
            config.environment = environment;
            let response = get(app_with(config).await, "/doc").await;
            assert_eq!(response.status, StatusCode::NOT_FOUND, "{environment}");
        }
    }
}
