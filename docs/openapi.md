# OpenAPI Documentation

The API uses [`utoipa`](https://docs.rs/utoipa) and [`utoipa-axum`](https://docs.rs/utoipa-axum) to generate an OpenAPI 3.1 document from route annotations and contract types.

## Viewing the Spec

With the API running locally (`ENVIRONMENT=local`), the OpenAPI JSON is at <http://localhost:3000/doc> and Swagger UI at <http://localhost:3000/ui>. They include the RSAuth and Habits operations. Both exist only in `local`. In every other environment they answer `404`, so a deployed API does not publish its route list. They belong to the API crate's `docs` feature, which is on by default and left out of the [container image](./deployment-container.md).

`GET /api` returns the API status. `GET /health` checks liveness and `GET /health/ready` checks PostgreSQL readiness.

## Authentication and Records

RSAuth handles first setup, OPAQUE sign-in, sessions and account administration under `/api`. Use `GET /api/auth/setup` for first-run status. A client makes its sign-in for the address it sends it to, which has to be [`AUTH_PUBLIC_URL`](env.md) ([RSAuth guide](https://github.com/atb00ker/rsauth/blob/main/docs/integration.md#the-servers-address)). After signing in, send `Authorization: Bearer <session-token>` with every protected request. All record operations use the authenticated account's own data.

| Method | Path | Operation |
| --- | --- | --- |
| GET | `/api/v1/links/taskies` | Reports the legacy connection as unavailable |
| POST | `/api/v1/sync` | Push and pull sealed habit and completion records |
| POST | `/api/v1/mcp` | Stateless MCP tools for signed-in accounts that allow server access |

The sync request contains `cursor` and `push`. Start with cursor zero and an empty push. Include
up to 500 changes in the `habits` and `completions` kinds. Each change includes an opaque
URL-safe `id`, `updatedAt` in Unix milliseconds, and `data`. The data is
`{"kid":"…","sealed":"…"}` or explicit null to delete. Supply the most recent record sequence
as `base`, or null for a new id. The server refuses stale revisions and does not use timestamps
to overwrite changes. The response is `{cursor, accepted, rejected, pull, more}`. Apply it and
keep pulling with an empty push while `more` is true.

RSAuth serves the vault under `/api/auth/vault`. Sync refuses plaintext, a missing vault and
changes under any key other than the current one. The readable habits, completion and summary
routes, and the decrypt sync route, were removed. The previous Taskies and Milestones connections
are tracked in [#99](https://github.com/host39/habits/issues/99) and
[#98](https://github.com/host39/habits/issues/98).

The hosted connector takes an RSAuth session token in the `Authorization` header. The
`search_habits` and `habit_summary` tools run only for the session's account. An account with
device-only access cannot use the hosted connector. Use the [on-device Copilot plugin](copilot.md)
for either access setting.

## Adding a Documented Route

1. Define request and response DTOs in `packages/contracts` with `ToSchema`. See [ADR-004](./adr/004-contracts-and-type-sharing.md).
2. Annotate the handler and register it with `routes!`:

   ```rust
   use axum::Json;
   use axum::extract::{Path, State};
   use habits_contracts::{DetailsResponse, WidgetDto};
   use habits_middleware::{Actor, HttpError};
   use utoipa_axum::router::OpenApiRouter;
   use utoipa_axum::routes;

   use crate::config::AppState;

   pub fn router() -> OpenApiRouter<AppState> {
       OpenApiRouter::new().routes(routes!(get))
   }

   #[utoipa::path(
       get,
       path = "/widgets/{widgetId}",
       tag = "widgets",
       security(("bearerAuth" = [])),
       params(("widgetId" = String, Path, description = "Widget id")),
       responses(
           (status = OK, body = DetailsResponse<WidgetDto>),
           (status = UNAUTHORIZED, body = habits_contracts::ErrorResponse),
           (status = NOT_FOUND, body = habits_contracts::ErrorResponse)
       )
   )]
   pub async fn get(
       State(state): State<AppState>,
       actor: Actor,
       Path(widget_id): Path<String>,
   ) -> Result<Json<DetailsResponse<WidgetDto>>, HttpError> {
       let widget = state.widgets.get(actor.id, &widget_id).await?;
       Ok(Json(DetailsResponse { data: widget.into() }))
   }
   ```

3. Merge the router into the protected router before applying the RSAuth guard in `apps/api/src/routes/mod.rs`. Add its tag to `ApiDoc` in `apps/api/src/routes/docs.rs`.
4. Restart the API and refresh `/doc` to see the new operation.

Routes registered with `routes!` share one handler function per path and method, and `split_for_parts` turns the collected router into the axum `Router` plus the OpenAPI document.

## Health Routes (Reference)

See [`apps/api/src/routes/health.rs`](../apps/api/src/routes/health.rs) for the current example using `HealthResponse` and `ReadyResponse` from `habits-contracts`.
