//! Only the built static assets and known browser routes are public.
use std::path::Path;

use axum::Router;
use axum::http::HeaderValue;
use axum::http::header::CACHE_CONTROL;
use axum::middleware::map_response;
use axum::response::Response;
use tower_http::services::{ServeDir, ServeFile};

use crate::AppState;

pub fn router(root: &Path) -> Router<AppState> {
    let assets = Router::new()
        .nest_service(
            "/static",
            ServeDir::new(root.join("static"))
                .precompressed_br()
                .precompressed_gzip(),
        )
        .layer(map_response(immutable));
    let mut pages = Router::new().nest_service("/icons", ServeDir::new(root.join("icons")));
    for file in [
        "/habits-icon.svg",
        "/manifest.webmanifest",
        "/service-worker.js",
    ] {
        pages = pages.route_service(file, ServeFile::new(root.join(&file[1..])));
    }
    for path in [
        "/",
        "/authorize",
        "/auth/email",
        "/auth/recover",
        "/auth/enroll",
        "/tracker",
        "/calendar",
        "/search",
        "/settings",
        "/archived",
        "/habits/{id}",
    ] {
        pages = pages.route_service(path, ServeFile::new(root.join("index.html")));
    }
    assets.merge(pages.layer(map_response(revalidate)))
}

/// Files under `/static` carry a content hash in their name, so a found one never changes.
async fn immutable(mut response: Response) -> Response {
    if response.status().is_success() {
        response.headers_mut().insert(
            CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
    response
}

/// An update changes the asset names a page points at, so a cached page must be checked first.
async fn revalidate(mut response: Response) -> Response {
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    response
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::header::{ACCEPT_ENCODING, CACHE_CONTROL, CONTENT_ENCODING, VARY};
    use axum::http::{Request, StatusCode};

    use crate::helpers::testing::{app_with, config, get, send};

    #[tokio::test]
    async fn serves_every_page_and_keeps_only_hashed_files_cached() {
        let root = std::env::temp_dir().join(format!("habits-web-{}", std::process::id()));
        std::fs::create_dir_all(root.join("static")).expect("bundle");
        std::fs::write(root.join("index.html"), "{}").expect("index");
        std::fs::write(root.join("static/app.0a1b2c.js"), "{}").expect("asset");
        std::fs::create_dir_all(root.join("icons")).expect("icons");
        for file in ["service-worker.js", "manifest.webmanifest", "icons/a.png"] {
            std::fs::write(root.join(file), "{}").expect("file");
        }
        let mut config = config();
        config.web_root = Some(root.to_str().expect("path").to_owned());
        let app = app_with(config).await;

        for path in [
            "/",
            "/authorize",
            "/auth/email",
            "/auth/recover",
            "/auth/enroll",
            "/tracker",
            "/calendar",
            "/search",
            "/settings",
            "/archived",
            "/habits/walk",
            "/service-worker.js",
            "/manifest.webmanifest",
            "/icons/a.png",
        ] {
            let response = get(app.clone(), path).await;
            assert_eq!(response.status, StatusCode::OK, "{path}");
            assert_eq!(response.headers[CACHE_CONTROL], "no-cache", "{path}");
        }
        let asset = get(app.clone(), "/static/app.0a1b2c.js").await;
        assert_eq!(asset.status, StatusCode::OK);
        assert_eq!(
            asset.headers[CACHE_CONTROL],
            "public, max-age=31536000, immutable"
        );
        assert!(asset.headers.get(CONTENT_ENCODING).is_none());
        assert_eq!(asset.headers[VARY], "accept-encoding");
        for (encoding, suffix) in [("br", "br"), ("gzip", "gz")] {
            std::fs::write(
                root.join(format!("static/app.0a1b2c.js.{suffix}")),
                "compressed",
            )
            .expect("compressed script");
            let request = Request::get("/static/app.0a1b2c.js")
                .header(ACCEPT_ENCODING, encoding)
                .body(Body::empty())
                .expect("request");
            let encoded = send(app.clone(), request).await;
            assert_eq!(encoded.status, StatusCode::OK);
            assert_eq!(encoded.headers[CONTENT_ENCODING], encoding);
            assert_eq!(encoded.headers[VARY], "accept-encoding");
            assert_eq!(encoded.headers[CACHE_CONTROL], asset.headers[CACHE_CONTROL]);
        }
        let missing = get(app.clone(), "/static/gone.js").await;
        assert_eq!(missing.status, StatusCode::NOT_FOUND);
        assert!(missing.headers.get(CACHE_CONTROL).is_none());
        assert_eq!(get(app, "/unknown").await.status, StatusCode::NOT_FOUND);
        std::fs::remove_dir_all(root).expect("cleanup");
    }
}
