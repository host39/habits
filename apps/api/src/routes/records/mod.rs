//! Habit and completion routes, mounted under the account guard at `/api/v1`.

use axum::Json;
use axum::extract::rejection::{PathRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use habits_contracts::{
    Completion, DetailsResponse, ErrorResponse, Habit, HabitSummary, ListResponse, PushChange,
    SyncRequest, SyncResponse,
};
use habits_core::records::{CivilDay, Push};
use habits_core::{DEFAULT_PAGE_SIZE, DomainError, DomainResult};
use habits_middleware::{Actor, HttpError, JsonBody, TASKIES_LINK_HEADER};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::IntoParams;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::config::AppState;

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_habits, create_habit))
        .routes(routes!(get_habit, update_habit, delete_habit))
        .routes(routes!(habit_summary))
        .routes(routes!(list_completions, create_completion))
        .routes(routes!(delete_completion))
        .routes(routes!(sync))
        .routes(routes!(decrypt))
}

#[derive(Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
struct Page {
    #[param(minimum = 1, maximum = 100)]
    limit: Option<u32>,
    offset: Option<u32>,
}

type PageQuery = Result<Query<Page>, QueryRejection>;
type RecordPath<T = String> = Result<Path<T>, PathRejection>;

fn path<T>(input: RecordPath<T>) -> DomainResult<T> {
    input
        .map(|Path(id)| id)
        .map_err(|_| DomainError::validation("Invalid record path."))
}

fn payload(record: impl Serialize) -> DomainResult<Value> {
    serde_json::to_value(record)
        .map_err(|error| DomainError::internal("api.records.serialize.failed", error))
}

async fn list(
    state: AppState,
    actor: Actor,
    habit_id: Option<&str>,
    query: PageQuery,
) -> Result<Json<ListResponse<Value>>, HttpError> {
    let Query(page) =
        query.map_err(|_| DomainError::validation("Invalid pagination parameters."))?;
    let (items, total) = state
        .records
        .list(
            actor.id,
            habit_id,
            page.limit.unwrap_or(DEFAULT_PAGE_SIZE),
            page.offset.unwrap_or(0),
        )
        .await?;
    Ok(Json(ListResponse { items, total }))
}

#[utoipa::path(
    get, path = "/habits", tag = "habits",
    security(("bearerAuth" = [])),
    params(Page),
    responses(
        (status = OK, body = ListResponse<Habit>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn list_habits(
    State(state): State<AppState>,
    actor: Actor,
    query: PageQuery,
) -> Result<Json<ListResponse<Value>>, HttpError> {
    list(state, actor, None, query).await
}

#[utoipa::path(
    post, path = "/habits", tag = "habits",
    security(("bearerAuth" = [])),
    request_body = Habit,
    responses(
        (status = CREATED, body = DetailsResponse<Habit>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = PAYLOAD_TOO_LARGE, body = ErrorResponse),
        (status = UNSUPPORTED_MEDIA_TYPE, body = ErrorResponse),
        (status = UNPROCESSABLE_ENTITY, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn create_habit(
    State(state): State<AppState>,
    actor: Actor,
    JsonBody(habit): JsonBody<Habit>,
) -> Result<(StatusCode, Json<DetailsResponse<Value>>), HttpError> {
    let data = state
        .records
        .create(actor.id, None, payload(habit)?)
        .await?;
    Ok((StatusCode::CREATED, Json(DetailsResponse { data })))
}

#[utoipa::path(
    get, path = "/habits/{id}", tag = "habits",
    security(("bearerAuth" = [])),
    params(("id" = String, Path)),
    responses(
        (status = OK, body = DetailsResponse<Habit>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn get_habit(
    State(state): State<AppState>,
    actor: Actor,
    habit: RecordPath,
) -> Result<Json<DetailsResponse<Value>>, HttpError> {
    let data = state.records.get(actor.id, &path(habit)?).await?;
    Ok(Json(DetailsResponse { data }))
}

#[derive(Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
struct SummaryQuery {
    #[param(format = Date)]
    on: Option<String>,
}

#[utoipa::path(
    get, path = "/habits/{id}/summary", tag = "habits",
    security(("bearerAuth" = [])),
    params(("id" = String, Path), SummaryQuery),
    responses(
        (status = OK, body = DetailsResponse<HabitSummary>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn habit_summary(
    State(state): State<AppState>,
    actor: Actor,
    habit: RecordPath,
    query: Result<Query<SummaryQuery>, QueryRejection>,
) -> Result<Json<DetailsResponse<HabitSummary>>, HttpError> {
    let Query(query) = query.map_err(|_| DomainError::validation("Invalid summary parameters."))?;
    let on = query
        .on
        .as_deref()
        .map(str::parse::<CivilDay>)
        .transpose()?;
    let summary = state
        .records
        .habit_summary(actor.id, &path(habit)?, on)
        .await?;
    Ok(Json(DetailsResponse {
        data: HabitSummary {
            total_completions: summary.total_completions,
            last_completion: summary.last_completion,
            next_occurrence: on.map(|_| summary.next_occurrence),
        },
    }))
}

#[utoipa::path(
    put, path = "/habits/{id}", tag = "habits",
    security(("bearerAuth" = [])),
    params(("id" = String, Path)),
    request_body = Habit,
    responses(
        (status = OK, body = DetailsResponse<Habit>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = PAYLOAD_TOO_LARGE, body = ErrorResponse),
        (status = UNSUPPORTED_MEDIA_TYPE, body = ErrorResponse),
        (status = UNPROCESSABLE_ENTITY, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn update_habit(
    State(state): State<AppState>,
    actor: Actor,
    id: RecordPath,
    JsonBody(habit): JsonBody<Habit>,
) -> Result<Json<DetailsResponse<Value>>, HttpError> {
    let data = state
        .records
        .update(actor.id, &path(id)?, payload(habit)?)
        .await?;
    Ok(Json(DetailsResponse { data }))
}

#[utoipa::path(
    delete, path = "/habits/{id}", tag = "habits",
    security(("bearerAuth" = [])),
    params(("id" = String, Path)),
    responses(
        (status = NO_CONTENT),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn delete_habit(
    State(state): State<AppState>,
    actor: Actor,
    habit: RecordPath,
) -> Result<StatusCode, HttpError> {
    state.records.delete(actor.id, None, &path(habit)?).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    get, path = "/habits/{id}/completions", tag = "completions",
    security(("bearerAuth" = [])),
    params(("id" = String, Path), Page),
    responses(
        (status = OK, body = ListResponse<Completion>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn list_completions(
    State(state): State<AppState>,
    actor: Actor,
    habit: RecordPath,
    query: PageQuery,
) -> Result<Json<ListResponse<Value>>, HttpError> {
    list(state, actor, Some(&path(habit)?), query).await
}

#[utoipa::path(
    post, path = "/habits/{id}/completions", tag = "completions",
    security(("bearerAuth" = [])),
    params(("id" = String, Path)),
    request_body = Completion,
    responses(
        (status = CREATED, description = "Recorded or replayed completion", body = DetailsResponse<Completion>),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = PAYLOAD_TOO_LARGE, body = ErrorResponse),
        (status = UNSUPPORTED_MEDIA_TYPE, body = ErrorResponse),
        (status = UNPROCESSABLE_ENTITY, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn create_completion(
    State(state): State<AppState>,
    actor: Actor,
    habit: RecordPath,
    JsonBody(event): JsonBody<Completion>,
) -> Result<(StatusCode, Json<DetailsResponse<Value>>), HttpError> {
    let data = state
        .records
        .create(actor.id, Some(&path(habit)?), payload(event)?)
        .await?;
    Ok((StatusCode::CREATED, Json(DetailsResponse { data })))
}

#[utoipa::path(
    delete, path = "/habits/{id}/completions/{eventId}", tag = "completions",
    security(("bearerAuth" = [])),
    params(("id" = String, Path), ("eventId" = String, Path)),
    responses(
        (status = NO_CONTENT),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "The account is encrypted", body = ErrorResponse),
        (status = NOT_FOUND, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn delete_completion(
    State(state): State<AppState>,
    actor: Actor,
    ids: RecordPath<(String, String)>,
) -> Result<StatusCode, HttpError> {
    let (habit, event) = path(ids)?;
    state.records.delete(actor.id, Some(&habit), &event).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    post, path = "/sync", tag = "sync",
    security(("bearerAuth" = [])),
    params(("X-Taskies-Link" = Option<String>, Header, description = "Taskies devices must send 1")),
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
    let mut markers = headers.get_all(TASKIES_LINK_HEADER).iter();
    let taskies = match markers.next() {
        None => false,
        Some(value) if value != "1" || markers.next().is_some() => {
            return Err(DomainError::validation("Invalid X-Taskies-Link header.").into());
        }
        Some(_) if !state.config.taskies_links_enabled => {
            return Err(DomainError::forbidden("Taskies links are disabled.").into());
        }
        Some(_) => true,
    };
    let push = changes(request.push, taskies)?;
    let result = if taskies {
        state
            .records
            .sync_taskies(actor.id, request.cursor, push)
            .await?
    } else {
        state.records.sync(actor.id, request.cursor, push).await?
    };
    Ok(Json(result))
}

/// Writes records of an encrypted account back in plaintext. Clients call it only while their
/// owner turns encryption off, before they disable the key vault.
#[utoipa::path(
    post, path = "/sync/decrypt", tag = "sync",
    security(("bearerAuth" = [])),
    request_body = SyncRequest,
    responses(
        (status = OK, body = SyncResponse),
        (status = BAD_REQUEST, body = ErrorResponse),
        (status = UNAUTHORIZED, body = ErrorResponse),
        (status = CONFLICT, description = "Encryption is off", body = ErrorResponse),
        (status = PAYLOAD_TOO_LARGE, body = ErrorResponse),
        (status = UNSUPPORTED_MEDIA_TYPE, body = ErrorResponse),
        (status = INTERNAL_SERVER_ERROR, body = ErrorResponse)
    )
)]
async fn decrypt(
    State(state): State<AppState>,
    actor: Actor,
    JsonBody(request): JsonBody<SyncRequest>,
) -> Result<Json<Value>, HttpError> {
    let push = changes(request.push, false)?;
    Ok(Json(
        state
            .records
            .decrypt(actor.id, request.cursor, push)
            .await?,
    ))
}

fn changes(push: Vec<PushChange>, taskies: bool) -> Result<Vec<Push>, HttpError> {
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
            taskies,
        })
        .collect())
}

#[cfg(all(test, feature = "docs"))]
mod tests {
    use serde_json::json;

    use crate::helpers::testing::{app, get};

    #[tokio::test]
    async fn documents_protected_routes_and_record_payloads() {
        let doc = get(app().await, "/doc").await.body;
        for (path, methods) in [
            ("/habits", &["get", "post"][..]),
            ("/habits/{id}", &["get", "put", "delete"]),
            ("/habits/{id}/summary", &["get"]),
            ("/habits/{id}/completions", &["get", "post"]),
            ("/habits/{id}/completions/{eventId}", &["delete"]),
            ("/sync", &["post"]),
            ("/sync/decrypt", &["post"]),
        ] {
            let operations = &doc["paths"][format!("/api/v1{path}")];
            for &method in methods {
                let operation = &operations[method];
                assert_eq!(
                    operation["security"],
                    json!([{"bearerAuth":[]}]),
                    "{method} {path}"
                );
                assert_eq!(
                    operation["responses"]["401"]["content"]["application/json"]["schema"]["$ref"],
                    "#/components/schemas/ErrorResponse"
                );
            }
        }
        let schemas = &doc["components"]["schemas"];
        assert!(schemas["Habit"].is_object());
        assert!(schemas["Completion"].is_object());
        for name in ["PushChange", "SyncRecord", "RecordVersion"] {
            let variants = &schemas[name]["properties"]["data"]["anyOf"];
            assert_eq!(variants[0]["$ref"], "#/components/schemas/Habit", "{name}");
            assert_eq!(
                variants[1]["$ref"], "#/components/schemas/Completion",
                "{name}"
            );
            assert_eq!(
                variants[2]["$ref"], "#/components/schemas/SealedRecord",
                "{name}"
            );
            assert_eq!(variants[3]["type"], "null", "{name}");
        }
    }
}
