//! Only exact browser origins may read responses. Authentication uses bearer
//! headers, never ambient cookies.
use axum::http::{HeaderValue, Method, header};
use tower_http::cors::{AllowOrigin, CorsLayer};
use url::Url;

use crate::request_id::REQUEST_ID_HEADER;

pub const TASKIES_LINK_HEADER: header::HeaderName =
    header::HeaderName::from_static("x-taskies-link");

#[derive(Clone, Debug, Default)]
pub struct CorsOptions {
    pub allow_localhost: bool,
    pub allowed_origins: Vec<String>,
}

fn local(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

pub fn valid_origin(value: &str) -> bool {
    Url::parse(value).is_ok_and(|url| {
        url.origin().ascii_serialization() == value
            && !value.contains('*')
            && (url.scheme() == "https" || (url.scheme() == "http" && local(&url)))
    })
}

fn allowed(value: &str, options: &CorsOptions) -> bool {
    valid_origin(value)
        && (options.allowed_origins.iter().any(|origin| origin == value)
            || options.allow_localhost && Url::parse(value).is_ok_and(|url| local(&url)))
}

pub fn cors(options: CorsOptions) -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin: &HeaderValue, _| {
            origin.to_str().is_ok_and(|value| allowed(value, &options))
        }))
        .allow_methods([
            Method::GET,
            Method::HEAD,
            Method::PUT,
            Method::POST,
            Method::DELETE,
            Method::PATCH,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            TASKIES_LINK_HEADER,
            REQUEST_ID_HEADER,
        ])
        .expose_headers([
            REQUEST_ID_HEADER,
            header::RETRY_AFTER,
            header::WWW_AUTHENTICATE,
        ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_explicit_origins_and_local_development() {
        let mut options = CorsOptions {
            allow_localhost: false,
            allowed_origins: vec!["https://tasks.example.org".into()],
        };
        assert!(allowed("https://tasks.example.org", &options));
        for origin in [
            "null",
            "https://tasks.example.org:8000",
            "https://*.example.org",
            "http://tasks.example.org",
            "https://tasks.example.org/",
            "https://other.example.org",
            "http://localhost:4000",
        ] {
            assert!(!allowed(origin, &options));
        }
        options.allow_localhost = true;
        assert!(allowed("http://localhost:4000", &options));
    }
}
