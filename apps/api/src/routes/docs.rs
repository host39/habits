//! OpenAPI document (`/doc`). See `docs/openapi.md`.

use std::sync::Arc;

use axum::routing::get;
use axum::{Json, Router};
use habits_contracts::ErrorResponse;
use utoipa::OpenApi;
use utoipa::openapi::OpenApi as OpenApiDocument;

use crate::config::AppState;

#[derive(OpenApi)]
#[openapi(
    info(
        title = "Habits API",
        version = "0.0.0",
        description = "Habits and account management."
    ),
    tags((name = "health", description = "Liveness and readiness checks"), (name="habits"), (name="completions"), (name="sync")),
    components(schemas(ErrorResponse))
)]
pub struct ApiDoc;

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

    use crate::helpers::testing::{app, get};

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
}
