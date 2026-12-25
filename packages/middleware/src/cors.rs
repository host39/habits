//! CORS for browser clients. Authentication uses bearer headers, never ambient cookies.
//!
//! An origin is allowed when it equals an entry in `allowed_origins` (scheme, host, and port, as
//! the browser sends it), or, with `allow_localhost`, when it is `localhost`, `127.0.0.1`, or
//! `[::1]` on any port. Only HTTPS origins and local HTTP ones pass.

use axum::http::{HeaderValue, Method, header};
use tower_http::cors::{AllowOrigin, CorsLayer};
use url::Url;

use crate::request_id::REQUEST_ID_HEADER;

pub const TASKIES_LINK_HEADER: header::HeaderName =
    header::HeaderName::from_static("x-taskies-link");

#[derive(Clone, Debug, Default)]
pub struct CorsOptions {
    /// Allow requests from localhost (useful for local development).
    pub allow_localhost: bool,
    /// Exact origins to allow, each one checked by [`origin`] (for example
    /// `https://app.example.com`).
    pub allowed_origins: Vec<String>,
}

pub fn cors(options: CorsOptions) -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(
            move |origin: &HeaderValue, _parts| {
                origin
                    .to_str()
                    .is_ok_and(|origin| is_allowed(origin, &options))
            },
        ))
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
            header::HeaderName::from_static("x-client-name"),
            TASKIES_LINK_HEADER,
            REQUEST_ID_HEADER,
        ])
        .expose_headers([
            REQUEST_ID_HEADER,
            header::RETRY_AFTER,
            header::WWW_AUTHENTICATE,
        ])
}

fn is_allowed(value: &str, options: &CorsOptions) -> bool {
    origin(value).is_some()
        && (options.allowed_origins.iter().any(|entry| entry == value)
            || (options.allow_localhost && Url::parse(value).is_ok_and(|url| is_localhost(&url))))
}

fn is_localhost(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

/// A configured origin in the form browsers send: `https://host` or `https://host:port`, or plain
/// HTTP on localhost, with no path, query, credentials, or wildcard. `None` for anything else, so a
/// typo stops the server at startup instead of silently allowing nothing or too much.
pub fn origin(entry: &str) -> Option<String> {
    let url = Url::parse(entry).ok()?;
    let secure = url.scheme() == "https" || (url.scheme() == "http" && is_localhost(&url));
    let exact = url.origin().ascii_serialization() == entry && !entry.contains('*');
    (secure && exact).then(|| entry.to_owned())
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
        assert!(is_allowed("https://tasks.example.org", &options));
        for origin in [
            "null",
            "https://tasks.example.org:8000",
            "https://*.example.org",
            "http://tasks.example.org",
            "https://tasks.example.org/",
            "https://other.example.org",
            "http://localhost:4000",
        ] {
            assert!(!is_allowed(origin, &options));
        }
        options.allow_localhost = true;
        assert!(is_allowed("http://localhost:4000", &options));
    }
}
