//! Account-scoped encrypted record sync.
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use habits_contracts::{ErrorResponse, PushChange, SyncRequest, SyncResponse};
use habits_core::{DomainError, records::Push};
use habits_middleware::{Actor, HttpError, JsonBody, TASKIES_LINK_HEADER};
use serde_json::Value;
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::config::AppState;

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().routes(routes!(sync))
}

#[utoipa::path(
    post, path = "/sync", tag = "sync",
    security(("bearerAuth" = [])),
    request_body = SyncRequest,
    responses(
        (status = OK, body = SyncResponse),
        (status = FORBIDDEN, body = ErrorResponse),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "A record does not match the account's key", body = ErrorResponse),
        (status = PAYLOAD_TOO_LARGE, body = ErrorResponse),
        (status = UNSUPPORTED_MEDIA_TYPE, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn sync(
    State(state): State<AppState>,
    actor: Actor,
    headers: HeaderMap,
    JsonBody(request): JsonBody<SyncRequest>,
) -> Result<Json<Value>, HttpError> {
    if headers.contains_key(TASKIES_LINK_HEADER) {
        return Err(DomainError::forbidden("This version of Taskies links is unavailable.").into());
    }
    Ok(Json(
        state
            .records
            .sync(actor.id, request.cursor, changes(request.push)?)
            .await?,
    ))
}

fn changes(push: Vec<PushChange>) -> Result<Vec<Push>, HttpError> {
    if push.len() > 500 {
        return Err(HttpError::Status {
            status: StatusCode::PAYLOAD_TOO_LARGE,
            body: Box::new(ErrorResponse::new(
                "A sync can push at most 500 changes.",
                "TOO_MANY_CHANGES",
            )),
        });
    }
    Ok(push
        .into_iter()
        .map(|change| Push {
            kind: change.kind,
            id: change.id,
            data: change.data,
            updated_at: change.updated_at,
            base: change.base,
        })
        .collect())
}

#[cfg(all(test, feature = "docs"))]
mod tests {
    use serde_json::json;

    use crate::helpers::testing::{app, get};

    #[tokio::test]
    async fn documents_only_protected_encrypted_record_sync() {
        let doc = get(app().await, "/doc").await.body;
        let paths = &doc["paths"];
        let sync = &paths["/api/v1/sync"]["post"];
        assert_eq!(sync["security"], json!([{"bearerAuth":[]}]));
        assert_eq!(
            sync["responses"]["401"]["content"]["application/json"]["schema"]["$ref"],
            "#/components/schemas/ErrorResponse",
        );
        for removed in ["/habits", "/habits/{id}/summary", "/sync/decrypt"] {
            assert!(paths[format!("/api/v1{removed}")].is_null());
        }
    }
}
