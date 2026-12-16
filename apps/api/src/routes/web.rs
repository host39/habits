//! Only the built static assets and known browser routes are public.
use std::path::Path;

use axum::Router;
use tower_http::services::{ServeDir, ServeFile};

use crate::AppState;

pub fn router(root: &Path) -> Router<AppState> {
    let mut web = Router::new()
        .nest_service("/static", ServeDir::new(root.join("static")))
        .route_service(
            "/habits-icon.svg",
            ServeFile::new(root.join("habits-icon.svg")),
        );
    for path in [
        "/",
        "/all",
        "/calendar",
        "/settings",
        "/archived",
        "/habits/{id}",
    ] {
        web = web.route_service(path, ServeFile::new(root.join("index.html")));
    }
    web
}
