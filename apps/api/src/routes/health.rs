//! Health routes: API info, liveness, and readiness (database connectivity).

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use habits_contracts::{HealthResponse, ReadyResponse, RootResponse};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::config::AppState;

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(root))
        .routes(routes!(health))
        .routes(routes!(ready))
}

#[utoipa::path(
    get,
    path = "/api",
    tag = "health",
    responses((status = OK, description = "API info", body = RootResponse))
)]
pub async fn root() -> Json<RootResponse> {
    Json(RootResponse {
        status: "ok".to_owned(),
    })
}

#[utoipa::path(
    get,
    path = "/health",
    tag = "health",
    responses((status = OK, description = "Liveness check", body = HealthResponse))
)]
pub async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "healthy".to_owned(),
    })
}

#[utoipa::path(
    get,
    path = "/health/ready",
    tag = "health",
    responses(
        (status = OK, description = "Readiness check: database connectivity", body = ReadyResponse),
        (status = SERVICE_UNAVAILABLE, description = "Service unavailable", body = ReadyResponse)
    )
)]
pub async fn ready(State(state): State<AppState>) -> (StatusCode, Json<ReadyResponse>) {
    if habits_database::ping(&state.db).await {
        let body = ReadyResponse {
            status: "healthy".to_owned(),
            database: "up".to_owned(),
        };
        (StatusCode::OK, Json(body))
    } else {
        let body = ReadyResponse {
            status: "unhealthy".to_owned(),
            database: "down".to_owned(),
        };
        (StatusCode::SERVICE_UNAVAILABLE, Json(body))
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use habits_database::{DbConfig, Env};
    use habits_middleware::REQUEST_ID_HEADER;
    use serde_json::json;

    use crate::helpers::testing::{app, app_with, config, get, send};

    #[tokio::test]
    async fn root_returns_api_info() {
        let response = get(app().await, "/api").await;
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body, json!({ "status": "ok" }));
    }

    #[tokio::test]
    async fn health_returns_healthy_status() {
        let response = get(app().await, "/health").await;
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body, json!({ "status": "healthy" }));
    }

    #[tokio::test]
    async fn ready_returns_503_when_the_database_is_unreachable() {
        let response = get(app().await, "/health/ready").await;
        assert_eq!(response.status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            response.body,
            json!({ "status": "unhealthy", "database": "down" })
        );
    }

    #[tokio::test]
    #[ignore = "requires Postgres; see the local checks in CLAUDE.md"]
    async fn ready_returns_healthy_when_the_database_is_reachable() {
        let db = DbConfig::parse(&Env::load()).expect("DB_* variables are set");
        let response = get(
            app_with(crate::AppConfig { db, ..config() }).await,
            "/health/ready",
        )
        .await;
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(
            response.body,
            json!({ "status": "healthy", "database": "up" })
        );
    }

    #[tokio::test]
    async fn only_configured_browser_origins_can_read_private_responses() {
        let mut settings = config();
        settings.cors_allowed_origins = vec!["https://tasks.example.org".into()];
        let app = app_with(settings).await;
        for (origin, allowed) in [
            ("https://tasks.example.org", true),
            ("https://other.example.org", false),
        ] {
            let request = Request::builder()
                .uri("/api/v1/habits")
                .header("Origin", origin)
                .body(Body::empty())
                .expect("request");
            let response = send(app.clone(), request).await;
            assert_eq!(response.status, StatusCode::UNAUTHORIZED);
            assert_eq!(response.headers["cache-control"], "no-store");
            assert_eq!(response.headers["x-frame-options"], "DENY");
            assert_eq!(
                response
                    .headers
                    .get("access-control-allow-origin")
                    .map(|v| v.to_str().unwrap()),
                allowed.then_some(origin)
            );
        }
    }

    #[tokio::test]
    async fn sync_preflight_allows_bearer_json_only_from_configured_origins() {
        let mut settings = config();
        settings.cors_allowed_origins = vec!["https://tasks.example.org".into()];
        let app = app_with(settings).await;
        for (origin, allowed) in [
            ("https://tasks.example.org", true),
            ("https://tasks.example.org:8000", false),
        ] {
            let request = Request::builder()
                .method("OPTIONS")
                .uri("/api/v1/sync")
                .header("origin", origin)
                .header("access-control-request-method", "POST")
                .header(
                    "access-control-request-headers",
                    "authorization,content-type",
                )
                .body(Body::empty())
                .expect("preflight");
            let response = send(app.clone(), request).await;
            assert_eq!(response.status, StatusCode::OK);
            assert_eq!(
                response
                    .headers
                    .get("access-control-allow-origin")
                    .map(|v| v.to_str().unwrap()),
                allowed.then_some(origin)
            );
            if allowed {
                let includes = |header: &str, value: &str| {
                    response.headers[header]
                        .to_str()
                        .unwrap()
                        .split(',')
                        .any(|item| item.trim().eq_ignore_ascii_case(value))
                };
                assert!(includes("access-control-allow-methods", "POST"));
                assert!(includes("access-control-allow-headers", "authorization"));
                assert!(includes("access-control-allow-headers", "content-type"));
            }
        }
    }

    #[tokio::test]
    async fn echoes_the_incoming_request_id() {
        let request = Request::builder()
            .uri("/health")
            .header(REQUEST_ID_HEADER, "ray-health")
            .body(Body::empty())
            .expect("request");
        let response = send(app().await, request).await;
        assert_eq!(response.headers[REQUEST_ID_HEADER], "ray-health");
    }

    #[tokio::test]
    async fn other_methods_return_the_error_envelope() {
        let request = Request::builder()
            .method("POST")
            .uri("/health")
            .body(Body::empty())
            .expect("request");
        let response = send(app().await, request).await;
        assert_eq!(response.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(response.headers["allow"], "GET,HEAD");
        assert_eq!(response.body["code"], "METHOD_NOT_ALLOWED");
        assert!(response.body["requestId"].is_string());
    }

    #[tokio::test]
    async fn unknown_routes_return_the_error_envelope() {
        let response = get(app().await, "/missing").await;
        assert_eq!(response.status, StatusCode::NOT_FOUND);
        assert_eq!(response.body["error"], "Not found");
        assert_eq!(response.body["code"], "NOT_FOUND");
        assert!(response.body["requestId"].is_string());
    }
}
