//! AWS Lambda entrypoint (optional). Build with `cargo lambda build -p habits-api --bin lambda
//! --features lambda --release`, or delete this file and the `lambda` feature for a server-only
//! deployment. See docs/deployment-lambda.md.
//!
//! The context is created once per cold start; warm invocations reuse the app and pool.

use std::net::{IpAddr, SocketAddr};

use axum::extract::{ConnectInfo, Request};
use axum::http::StatusCode;
use axum::middleware::{Next, from_fn};
use axum::response::Response;
use habits_api::helpers::bootstrap::ApiContext;
use lambda_http::request::RequestContext;

#[tokio::main]
async fn main() -> Result<(), lambda_http::Error> {
    let context = ApiContext::create().await?;
    lambda_http::run(context.app.layer(from_fn(gateway_peer))).await
}

/// Use API Gateway's connection metadata for RSAuth's per-IP limits.
async fn gateway_peer(mut request: Request, next: Next) -> Result<Response, StatusCode> {
    let source = match request.extensions().get::<RequestContext>() {
        Some(RequestContext::ApiGatewayV1(context)) => context.identity.source_ip.as_deref(),
        Some(RequestContext::ApiGatewayV2(context)) => context.http.source_ip.as_deref(),
        _ => None,
    };
    let Some(ip) = source.and_then(|value| value.parse::<IpAddr>().ok()) else {
        tracing::error!("api.lambda.peer-missing");
        return Err(StatusCode::INTERNAL_SERVER_ERROR);
    };
    request
        .extensions_mut()
        .insert(ConnectInfo(SocketAddr::new(ip, 0)));
    Ok(next.run(request).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::Router;
    use axum::body::Body;
    use axum::routing::get;
    use lambda_http::aws_lambda_events::event::apigw::{
        ApiGatewayProxyRequestContext, ApiGatewayV2httpRequestContext,
    };
    use tower::ServiceExt;

    #[tokio::test]
    async fn trusts_only_gateway_metadata() {
        let app = Router::new()
            .route(
                "/",
                get(|ConnectInfo(peer): ConnectInfo<SocketAddr>| async move {
                    assert_eq!(peer.ip().to_string(), "192.0.2.1");
                }),
            )
            .layer(from_fn(gateway_peer));
        let request = || {
            Request::builder()
                .header("x-forwarded-for", "192.0.2.2")
                .body(Body::empty())
                .expect("request")
        };
        let response = app.clone().oneshot(request()).await.expect("response");
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);

        let mut rest = ApiGatewayProxyRequestContext::default();
        rest.identity.source_ip = Some("192.0.2.1".into());
        let mut http = ApiGatewayV2httpRequestContext::default();
        http.http.source_ip = Some("192.0.2.1".into());
        for gateway in [
            RequestContext::ApiGatewayV1(rest),
            RequestContext::ApiGatewayV2(http),
        ] {
            let mut request = request();
            request.extensions_mut().insert(gateway);
            let response = app.clone().oneshot(request).await.expect("response");
            assert_eq!(response.status(), StatusCode::OK);
        }
    }
}
