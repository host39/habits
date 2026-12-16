use std::time::Duration;

use axum::extract::Request;
use axum::http::{HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use habits_contracts::ErrorResponse;

use crate::HttpError;

pub async fn protect(request: Request, next: Next) -> Response {
    let private = request.uri().path().starts_with("/api/");
    let mut response = match tokio::time::timeout(Duration::from_secs(30), next.run(request)).await
    {
        Ok(response) => response,
        Err(_) => HttpError::Status {
            status: StatusCode::REQUEST_TIMEOUT,
            body: Box::new(ErrorResponse::new("Request timed out.", "TIMEOUT")),
        }
        .into_response(),
    };
    let headers = response.headers_mut();
    for (key, value) in [
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "no-referrer"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=()",
        ),
        ("strict-transport-security", "max-age=31536000"),
        (
            "content-security-policy",
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'none'",
        ),
    ] {
        headers.insert(key, HeaderValue::from_static(value));
    }
    if private {
        headers.insert("cache-control", HeaderValue::from_static("no-store"));
    }
    response
}
