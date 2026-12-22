//! Route modules. Each exposes `router()` with its OpenAPI-documented handlers; mount it here.

#[cfg(feature = "docs")]
pub mod docs;
pub mod health;
pub mod records;
pub mod web;

use axum::{Json, extract::State};
use habits_contracts::{ErrorResponse, TaskiesCapability};
use habits_middleware::{RsAuth, not_found};
use utoipa::OpenApi;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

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

/// Every documented route, collected into one router plus the OpenAPI document.
pub fn router(auth: &RsAuth) -> OpenApiRouter<AppState> {
    let protected = records::router().fallback(not_found).layer(auth.guard());
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .merge(health::router())
        .routes(routes!(taskies))
        .nest("/api", auth.router())
        .nest("/api/v1", protected)
}

#[utoipa::path(
    get, path = "/api/v1/links/taskies", tag = "sync",
    responses((status = OK, body = TaskiesCapability))
)]
async fn taskies(State(state): State<AppState>) -> Json<TaskiesCapability> {
    Json(TaskiesCapability {
        app: "habits".to_owned(),
        enabled: state.config.taskies_links_enabled,
    })
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::header::{AUTHORIZATION, WWW_AUTHENTICATE};
    use axum::http::{Method, Request, StatusCode};
    use habits_middleware::REQUEST_ID_HEADER;
    use rsauth::ClientInfo;
    use rsauth::testing::FakeOpaque;
    use serde_json::json;

    use crate::helpers::testing::{SETUP_TOKEN, app, app_with, auth, config, get, send};
    use crate::{AppDependencies, create_app};

    #[tokio::test]
    async fn public_capability_and_preflight() {
        for enabled in [false, true] {
            let mut config = config();
            config.taskies_links_enabled = enabled;
            config.cors_allowed_origins = vec!["https://tasks.example.org".into()];
            let app = app_with(config).await;
            let response = get(app.clone(), "/api/v1/links/taskies").await;
            assert_eq!(response.status, StatusCode::OK);
            assert_eq!(response.body, json!({"app":"habits", "enabled":enabled}));
            assert_eq!(response.headers["cache-control"], "no-store");

            let request = Request::builder()
                .method(Method::OPTIONS)
                .uri("/api/v1/sync")
                .header("origin", "https://tasks.example.org")
                .header("access-control-request-method", "POST")
                .header(
                    "access-control-request-headers",
                    "authorization,content-type,x-taskies-link",
                )
                .body(Body::empty())
                .expect("preflight");
            let headers = send(app, request).await.headers;
            assert_eq!(
                headers["access-control-allow-origin"],
                "https://tasks.example.org"
            );
            let allowed = headers["access-control-allow-headers"]
                .to_str()
                .expect("allowed headers");
            for name in ["authorization", "content-type", "x-taskies-link"] {
                assert!(allowed.split(',').any(|value| value.trim() == name));
            }
        }
    }

    #[tokio::test]
    async fn setup_is_public_and_password_only() {
        let response = get(app().await, "/api/auth/setup").await;
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body["data"]["needsSetup"], true);
        assert_eq!(response.body["data"]["methods"], json!(["password"]));
        assert_eq!(response.body["data"]["registration"], "off");
    }

    #[tokio::test]
    async fn account_and_habit_routes_require_a_session() {
        let app = app().await;
        for path in [
            "/api/auth/me",
            "/api/admin/users",
            "/api/v1/habits",
            "/api/v1/habits/walk/summary",
        ] {
            let response = get(app.clone(), path).await;
            assert_eq!(response.status, StatusCode::UNAUTHORIZED, "{path}");
            assert_eq!(response.headers[WWW_AUTHENTICATE], "Bearer");
            assert_eq!(response.body["code"], "UNAUTHORIZED");
            assert_eq!(
                response.body["requestId"],
                response.headers[REQUEST_ID_HEADER]
                    .to_str()
                    .expect("request id")
            );
        }
    }

    #[tokio::test]
    async fn logout_revokes_access_immediately() {
        let auth = auth().await;
        let opaque = auth.opaque().expect("password provider");
        let registration = opaque
            .register_start("test_user", &FakeOpaque::request())
            .await
            .expect("registration");
        let signed = opaque
            .register_finish(
                registration.token.expose(),
                "Test User",
                Some(SETUP_TOKEN),
                &FakeOpaque::upload("test passphrase"),
                &ClientInfo::default(),
            )
            .await
            .expect("first administrator");

        let config = config();
        let db = habits_database::create_pool(&config.db);
        let app = create_app(AppDependencies { config, db, auth });
        let request = |method, path: &'static str| {
            Request::builder()
                .method(method)
                .uri(path)
                .header(AUTHORIZATION, format!("Bearer {}", signed.token.expose()))
                .body(Body::empty())
                .expect("request")
        };
        let protected = || request(Method::GET, "/api/v1/missing");
        assert_eq!(
            send(app.clone(), protected()).await.status,
            StatusCode::NOT_FOUND
        );
        let logout = send(app.clone(), request(Method::POST, "/api/auth/logout")).await;
        assert_eq!(logout.status, StatusCode::NO_CONTENT);
        assert_eq!(
            send(app, protected()).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
}
