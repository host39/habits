# OpenAPI Documentation

The API uses [`utoipa`](https://docs.rs/utoipa) and [`utoipa-axum`](https://docs.rs/utoipa-axum) to generate an OpenAPI 3.1 document from route annotations and contract types.

## Viewing the Spec

With the API running locally (`ENVIRONMENT=local`), the OpenAPI JSON is at <http://localhost:3000/doc> and Swagger UI at <http://localhost:3000/ui>. They include the RSAuth and Habits operations. Both exist only in `local`. In every other environment they answer `404`, so a deployed API does not publish its route list. They belong to the API crate's `docs` feature, which is on by default and left out of the [container image](./deployment-container.md).

`GET /api` returns the API status. `GET /health` checks liveness and `GET /health/ready` checks PostgreSQL readiness.

## Authentication and Records

RSAuth handles first setup, OPAQUE sign-in, sessions and account administration under `/api`. Use `GET /api/auth/setup` for first-run status. A client makes its sign-in for the address it sends it to, which has to be [`AUTH_PUBLIC_URL`](env.md) ([RSAuth guide](https://github.com/atb00ker/rsauth/blob/main/docs/integration.md#the-servers-address)). After signing in, send `Authorization: Bearer <session-token>` with every protected request. All record operations use the authenticated account's own data.

| Method | Path | Operation |
| --- | --- | --- |
| GET, POST | `/api/v1/habits` | List or create habits |
| GET, PUT, DELETE | `/api/v1/habits/{id}` | Read, replace or delete a habit |
| GET | `/api/v1/habits/{id}/summary` | Read completion count, last completion, and optionally the next occurrence |
| GET, POST | `/api/v1/habits/{id}/completions` | List completions or record an event |
| DELETE | `/api/v1/habits/{id}/completions/{eventId}` | Delete a completion |
| GET | `/api/v1/links/taskies` | Public capability with `app` and `enabled`, independent of the web UI |
| POST | `/api/v1/sync` | Push and pull account records using the Taskies sync envelope |
| POST | `/api/v1/sync/decrypt` | Write plaintext records back before encryption is turned off |

A signed-in Milestones client can request a habit summary from the Habits API. The response wraps `totalCompletions` and `lastCompletion` in `data`. The count excludes undone events and the date is the latest recorded local day, or `null` when no completions exist. Pass `?on=YYYY-MM-DD` with the viewer’s local civil day to include `nextOccurrence`. Habits calculates it using the current schedule and live completion counts. It returns `null` for archived habits or when there is no upcoming occurrence. The summary does not include schedule revisions or event history. Configure the exact Milestones web origin in [`CORS_ALLOWED_ORIGINS`](env.md). Open the full habit at `/habits/{id}` on the Habits web origin.

List routes default to 25 records and accept `limit` from 1 to 100 and a nonnegative `offset`. The request limit is 2 MiB. Each record can contain up to 32 KiB of compact JSON. Use 1–200 URL-safe characters for record IDs (letters, digits, dot, underscore, tilde or hyphen, excluding `.` and `..`). Stored dates and requested civil dates run from 1900 through 2100. A forecast may extend beyond that range.

The sync route accepts a JSON object with `cursor` and `push`. Start with `{"cursor":0,"push":[]}`. Include up to 500 changes per request using the `habits` and `completions` kinds. Each change includes `id`, `updatedAt` in Unix milliseconds, and `data`. Use `data: null` to delete and `base` for the last known record sequence, if any.

The response is the raw object `{cursor, accepted, rejected, pull, more}`. Apply the returned changes and use the returned cursor for the next pull. While `more` is true, keep pulling with an empty push list. See `/doc` for the record schemas and per-change rejection reasons.

## Encrypted Accounts

RSAuth serves the account's key vault under `/api/auth/vault`. While an account has a vault, `data` in sync requests and responses is `{"kid": "...", "sealed": "..."}` for both kinds, or `null`. Each push needs the exact last sequence as `base`. The server answers 409 with a `code`:

| Code | Meaning |
| --- | --- |
| `ENCRYPTION_REQUIRED` | The account is encrypted. The request carried plaintext or another key, used a REST record route, or came from Taskies |
| `ENCRYPTION_OFF` | The account is not encrypted, and the request carried a sealed record or called `/api/v1/sync/decrypt` |

Nothing from a refused request is stored. See [ADR-006](./adr/006-end-to-end-encryption.md) for the design.

## Optional Taskies Sync

Both apps work independently. To pair them, enable `TASKIES_LINKS_ENABLED` in Habits and explicitly connect from a plaintext Taskies account to a Habits account without encryption. For browsers, allow the exact Taskies origin. Habits never calls Taskies. Taskies checks the [integration contract](https://github.com/host39/taskies/blob/main/docs/integrations.md) capability and sends `X-Taskies-Link: 1` on authenticated sync. A disabled deployment returns 403 for those requests. Do not retry without the header.

For marked pushes, changes to links and scheduled completion IDs starting with `occurrence-`, use the exact last sequence as `base`. Only new records take a null base. A newer timestamp cannot revive a deleted occurrence. Use the tombstone sequence for an intentional re-add.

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
