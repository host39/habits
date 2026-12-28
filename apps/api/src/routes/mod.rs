//! Route modules. Each exposes `router()` with its OpenAPI-documented handlers; mount it here.

#[cfg(feature = "docs")]
pub mod docs;
pub mod health;
mod milestones;
mod oauth;
pub mod records;
mod tools;
pub mod web;

use habits_contracts::ErrorResponse;
use habits_middleware::{RsAuth, not_found};
use utoipa::OpenApi;
use utoipa_axum::router::OpenApiRouter;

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
    let protected = records::router()
        .merge(milestones::router())
        .fallback(not_found)
        .layer(auth.guard());
    let router = OpenApiRouter::with_openapi(ApiDoc::openapi())
        .merge(health::router())
        .nest("/api", auth.router())
        .nest("/api/v1", protected);
    if auth.access_tokens().is_some() {
        router.merge(OpenApiRouter::from(
            oauth::router(auth).merge(tools::router(auth)),
        ))
    } else {
        router
    }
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
    async fn preflight_allows_supported_headers_and_omits_the_old_taskies_header() {
        let mut config = config();
        config.cors_allowed_origins = vec!["https://tasks.example.org".into()];
        let app = app_with(config).await;
        let request = Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/v1/sync")
            .header("origin", "https://tasks.example.org")
            .header("access-control-request-method", "POST")
            .header(
                "access-control-request-headers",
                "authorization,content-type,x-taskies-link,x-client-name",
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
        for name in ["authorization", "content-type", "x-client-name"] {
            assert!(allowed.split(',').any(|value| value.trim() == name));
        }
        assert!(
            !allowed
                .split(',')
                .any(|value| value.trim() == "x-taskies-link")
        );
    }

    #[tokio::test]
    async fn setup_is_public_and_password_only() {
        let response = get(app().await, "/api/auth/setup").await;
        assert_eq!(response.status, StatusCode::OK);
        assert_eq!(response.body["data"]["needsSetup"], true);
        assert_eq!(response.body["data"]["methods"], json!(["password"]));
        assert_eq!(response.body["data"]["registration"], "off");
        assert_eq!(response.body["data"]["passwordRecovery"], false);
        assert_eq!(
            response.body["data"]["administratorPasswordEnrollment"],
            true
        );
        assert_eq!(response.body["data"]["administratorMfaReset"], false);
        assert_eq!(
            response.headers["habits-account-origin"],
            "https://habits.example"
        );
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

    async fn administrator(auth: &rsauth::RsAuth) -> rsauth::SessionToken {
        let opaque = auth.opaque().expect("password provider");
        let registration = opaque
            .register_start("test_user", &FakeOpaque::request())
            .await
            .expect("registration");
        opaque
            .register_finish(
                registration.token.expose(),
                "Test User",
                Some(SETUP_TOKEN),
                &FakeOpaque::upload("test passphrase"),
                &ClientInfo::default(),
            )
            .await
            .expect("first administrator")
            .token
    }

    #[tokio::test]
    async fn logout_revokes_access_immediately() {
        let auth = auth().await;
        let session = administrator(&auth).await;
        let config = config();
        let db = habits_database::create_pool(&config.db);
        let app = create_app(AppDependencies { config, db, auth });
        let request = |method, path: &'static str| {
            Request::builder()
                .method(method)
                .uri(path)
                .header(AUTHORIZATION, format!("Bearer {}", session.expose()))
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

    #[cfg(feature = "docs")]
    #[tokio::test]
    async fn connector_cannot_use_any_session_route() {
        let auth = auth().await;
        let session = administrator(&auth).await;
        let user = auth
            .service()
            .verify(session.expose())
            .await
            .expect("session");
        let service = auth.access_tokens().expect("tokens");
        let create =
            |scope| service.create(&user, rsauth::NewAccessToken::new("test", vec![scope], 1));
        let reader = create(rsauth::Scope::Read).await.expect("reader");
        let writer = create(rsauth::Scope::Write).await.expect("writer");
        let config = config();
        let db = habits_database::create_pool(&config.db);
        let app = create_app(AppDependencies {
            config,
            db,
            auth: auth.clone(),
        });
        let request = |path: &str, method: &str, token: &rsauth::SessionToken| {
            Request::builder()
                .uri(path)
                .method(method)
                .header(AUTHORIZATION, format!("Bearer {}", token.expose()))
                .header("content-type", "application/json")
                .body(Body::from(
                    r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
                ))
                .expect("request")
        };
        let list = |token| send(app.clone(), request("/api/v1/mcp", "POST", token));
        assert_eq!(list(&session).await.status, StatusCode::UNAUTHORIZED);
        assert_eq!(list(&writer.token).await.status, StatusCode::FORBIDDEN);
        assert_eq!(list(&reader.token).await.status, StatusCode::OK);

        let doc = get(app.clone(), "/doc").await.body;
        let mut protected = vec![("/api/v1/oauth/authorize".to_owned(), "POST".to_owned())];
        for (path, operations) in doc["paths"].as_object().expect("paths") {
            let path = path
                .split('/')
                .map(|part| {
                    if part.starts_with('{') {
                        "00000000-0000-4000-8000-000000000001"
                    } else {
                        part
                    }
                })
                .collect::<Vec<_>>()
                .join("/");
            for (method, operation) in operations.as_object().expect("methods") {
                if operation["security"]
                    .as_array()
                    .is_some_and(|requirements| {
                        requirements
                            .iter()
                            .any(|entry| entry.get("bearerAuth").is_some())
                    })
                {
                    protected.push((path.clone(), method.to_uppercase()));
                }
            }
        }
        for required in [
            "/api/auth/me",
            "/api/auth/vault/open",
            "/api/v1/habits",
            "/api/v1/habits/00000000-0000-4000-8000-000000000001/summary",
            "/api/v1/sync",
            "/api/admin/users",
            "/api/auth/tokens",
        ] {
            assert!(
                protected.iter().any(|(path, _)| path == required),
                "{required}"
            );
        }
        for (path, method) in protected {
            let response = send(app.clone(), request(&path, &method, &reader.token)).await;
            assert_eq!(response.status, StatusCode::UNAUTHORIZED, "{method} {path}");
        }
        service
            .revoke(&user, reader.access_token.id)
            .await
            .expect("revoked");
        assert_eq!(list(&reader.token).await.status, StatusCode::UNAUTHORIZED);
    }
}
