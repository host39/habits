//! Account-scoped encrypted record sync.
use axum::{Json, extract::State, http::StatusCode};
use habits_contracts::{
    AcceptedChange, ErrorResponse, PushChange, RecordData, RecordKind, RecordVersion,
    RejectedChange, SealedRecord, SyncRecord, SyncRequest, SyncResponse,
};
use habits_core::records::{Envelope, InvalidField, Kind, Push, Rejection, SyncResult};
use habits_middleware::{Actor, HttpError, JsonBody};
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
    JsonBody(request): JsonBody<SyncRequest>,
) -> Result<Json<SyncResponse>, HttpError> {
    let result = state
        .records
        .sync(actor.id, request.cursor, changes(request.push)?)
        .await?;
    Ok(Json(response(result)))
}

fn record_kind(kind: Kind) -> RecordKind {
    match kind {
        Kind::Habit => RecordKind::Habits,
        Kind::Completion => RecordKind::Completions,
    }
}

fn record_data(data: Option<Envelope>) -> RecordData {
    match data {
        Some(Envelope { kid, sealed }) => RecordData::Sealed(SealedRecord { kid, sealed }),
        None => RecordData::Deleted,
    }
}

fn field_name(field: InvalidField) -> &'static str {
    match field {
        InvalidField::Kind => "kind",
        InvalidField::Id => "id",
        InvalidField::Data => "data",
        InvalidField::UpdatedAt => "updatedAt",
        InvalidField::Base => "base",
    }
}

fn rejection(reason: Rejection) -> RejectedChange {
    match reason {
        Rejection::Invalid { kind, id, field } => RejectedChange::Invalid {
            kind,
            id,
            message: format!("Invalid field: {}.", field_name(field)),
        },
        Rejection::Limit { kind, id } => RejectedChange::Invalid {
            kind,
            id,
            message: "This account has reached its record limit.".into(),
        },
        Rejection::Conflict(record) => RejectedChange::Conflict {
            kind: record_kind(record.kind),
            id: record.id,
            current: RecordVersion {
                data: record_data(record.data),
                seq: record.seq,
                updated_at: record.updated_at,
            },
        },
    }
}

fn response(result: SyncResult) -> SyncResponse {
    SyncResponse {
        cursor: result.cursor,
        accepted: result
            .accepted
            .into_iter()
            .map(|change| AcceptedChange {
                kind: record_kind(change.kind),
                id: change.id,
                seq: change.seq,
            })
            .collect(),
        rejected: result.rejected.into_iter().map(rejection).collect(),
        pull: result
            .pull
            .into_iter()
            .map(|record| SyncRecord {
                kind: record_kind(record.kind),
                id: record.id,
                data: record_data(record.data),
                seq: record.seq,
                updated_at: record.updated_at,
            })
            .collect(),
        more: result.more,
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rejections_keep_the_wire_messages_and_current_tombstone() {
        let rejected = [
            Rejection::Invalid {
                kind: "other".into(),
                id: "x".into(),
                field: InvalidField::UpdatedAt,
            },
            Rejection::Limit {
                kind: "habits".into(),
                id: "h".into(),
            },
            Rejection::Conflict(habits_core::records::Record {
                kind: Kind::Completion,
                id: "c".into(),
                seq: 4,
                updated_at: 20,
                data: None,
            }),
        ]
        .map(rejection);
        assert_eq!(
            json!(rejected),
            json!([
                {"kind":"other","id":"x","reason":"invalid","message":"Invalid field: updatedAt."},
                {"kind":"habits","id":"h","reason":"invalid","message":"This account has reached its record limit."},
                {"kind":"completions","id":"c","reason":"conflict","current":{"data":null,"seq":4,"updatedAt":20}}
            ])
        );
    }
}

#[cfg(all(test, feature = "docs"))]
mod docs_tests {
    use serde_json::json;

    use crate::helpers::testing::{app, get};

    #[tokio::test]
    async fn documents_protected_encrypted_sync_and_read_only_summaries() {
        let doc = get(app().await, "/doc").await.body;
        let paths = &doc["paths"];
        let sync = &paths["/api/v1/sync"]["post"];
        assert_eq!(sync["security"], json!([{"bearerAuth":[]}]));
        assert_eq!(
            sync["responses"]["401"]["content"]["application/json"]["schema"]["$ref"],
            "#/components/schemas/ErrorResponse",
        );
        assert_eq!(
            paths["/api/v1/habits"]["get"]["security"],
            json!([{"bearerAuth":[]}])
        );
        assert_eq!(
            paths["/api/v1/habits/{id}/summary"]["get"]["security"],
            json!([{"bearerAuth":[]}])
        );
        assert!(paths["/api/v1/habits"]["post"].is_null());
        for removed in ["/sync/decrypt", "/links/taskies"] {
            assert!(paths[format!("/api/v1{removed}")].is_null());
        }
    }
}
