//! Read-only habit links for authenticated Milestones sessions.
use axum::Json;
use axum::extract::rejection::QueryRejection;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use habits_contracts::{DetailsResponse, ErrorResponse, HabitChoice, HabitSummary, ListResponse};
use habits_core::{DEFAULT_PAGE_SIZE, DomainError};
use habits_device::{Date, Profile, validation};
use habits_middleware::HttpError;
use rsauth::{AuthError, AuthUser};
use serde::Deserialize;
use utoipa::IntoParams;
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::config::AppState;
use crate::routes::tools::{DEADLINE, open_profile};

pub fn router() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list))
        .routes(routes!(summary))
}

#[derive(Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
struct Page {
    #[param(minimum = 1, maximum = 100)]
    limit: Option<u32>,
    offset: Option<u32>,
}

#[derive(Deserialize, IntoParams)]
#[serde(deny_unknown_fields)]
#[into_params(parameter_in = Query)]
struct SummaryDay {
    #[param(format = Date)]
    on: Option<String>,
}

#[utoipa::path(
    get, path = "/habits", tag = "habits",
    security(("bearerAuth" = [])),
    params(Page),
    responses((status = OK, body = ListResponse<HabitChoice>), (status = "4XX", body = ErrorResponse))
)]
async fn list(
    State(state): State<AppState>,
    user: AuthUser,
    query: Result<Query<Page>, QueryRejection>,
) -> Result<Json<ListResponse<HabitChoice>>, HttpError> {
    let Query(page) =
        query.map_err(|_| DomainError::validation("Invalid pagination parameters."))?;
    let limit = page.limit.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, 100) as usize;
    let offset = page.offset.unwrap_or_default() as usize;
    read(&state, &user, |profile| {
        let habits = profile.habits();
        let total = habits.len() as u64;
        let items = habits
            .skip(offset)
            .take(limit)
            .map(|habit| HabitChoice {
                id: habit["id"].as_str().unwrap_or_default().to_owned(),
                name: habit["name"].as_str().unwrap_or_default().to_owned(),
                archived: habit["archived"].as_bool().unwrap_or_default(),
            })
            .collect();
        Ok(Json(ListResponse { items, total }))
    })
    .await
}

#[utoipa::path(
    get, path = "/habits/{id}/summary", tag = "habits",
    security(("bearerAuth" = [])),
    params(("id" = String, Path), SummaryDay),
    responses((status = OK, body = DetailsResponse<HabitSummary>), (status = "4XX", body = ErrorResponse))
)]
async fn summary(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<String>,
    query: Result<Query<SummaryDay>, QueryRejection>,
) -> Result<Json<DetailsResponse<HabitSummary>>, HttpError> {
    if !validation::valid_id(&id) {
        return Err(DomainError::validation("Invalid habit id.").into());
    }
    let Query(query) = query.map_err(|_| DomainError::validation("Invalid summary parameters."))?;
    let day = query
        .on
        .as_deref()
        .map(|value| {
            validation::parse_day(value)
                .ok_or_else(|| DomainError::validation("Invalid summary day."))
        })
        .transpose()?;
    read(&state, &user, |profile| {
        let summary = profile
            .summary(&id, day.unwrap_or(Date::MIN))
            .map_err(|_| DomainError::validation("The habit schedule is invalid."))?
            .ok_or_else(|| DomainError::not_found("Habit", &id))?;
        Ok(Json(DetailsResponse {
            data: HabitSummary {
                total_completions: summary.total_completions as i64,
                last_completion: summary.last_completion,
                next_occurrence: day.map(|_| summary.next_occurrence),
            },
        }))
    })
    .await
}

async fn read<T>(
    state: &AppState,
    user: &AuthUser,
    read: impl FnOnce(&Profile) -> Result<T, HttpError>,
) -> Result<T, HttpError> {
    let result = tokio::time::timeout(DEADLINE, async {
        // Milestones may refresh several linked habits concurrently.
        let _turn = state.tool_slot.lock().await;
        open_profile(state, user.user_id, "Milestones habit link", read).await
    })
    .await;
    match result {
        Ok(Err(HttpError::Auth(auth))) if matches!(auth.error(), Some(AuthError::VaultClosed)) => {
            Err(HttpError::Status {
                status: StatusCode::FORBIDDEN,
                body: Box::new(ErrorResponse::new(
                    "Only your devices can open this Habits account.",
                    AuthError::VaultClosed.code(),
                )),
            })
        }
        Ok(result) => result,
        Err(_) => Err(HttpError::Status {
            status: StatusCode::GATEWAY_TIMEOUT,
            body: Box::new(ErrorResponse::new(
                "The habit request exceeded its time limit.",
                "HABITS_TIMEOUT",
            )),
        }),
    }
}
