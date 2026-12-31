//! Stateless MCP endpoint for a read-only connection to an account that allows server access.
use std::collections::BTreeMap;
use std::time::Duration;

use axum::extract::State;
use axum::http::{HeaderValue, StatusCode, header::WWW_AUTHENTICATE};
use axum::middleware::map_response;
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use habits_core::DomainError;
use habits_device::{Call, Profile, TOOLS};
use habits_middleware::{HttpError, JsonBody, RsAuth};
use rsauth::vault::{DataKey, Envelope, Keys, Kid, RetiredKey};
use rsauth::{AccountKey, AuthError, AuthUser, Scope, UserId};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::AppState;

pub(super) const DEADLINE: Duration = Duration::from_secs(5);
const MAX_ENCODED_BYTES: usize = 32 * 1024 * 1024;
const MAX_RECORDS: usize = 50_000;

#[derive(Deserialize)]
struct Message {
    jsonrpc: String,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

pub fn router(auth: &RsAuth) -> Router<AppState> {
    let challenge = HeaderValue::try_from(format!(
        r#"Bearer resource_metadata="{}/.well-known/oauth-protected-resource/api/v1/mcp""#,
        auth.config().public_url()
    ))
    .expect("configured public URL");
    Router::new()
        .route("/api/v1/mcp", axum::routing::post(handle))
        .layer(auth.guard().scope(Scope::Read))
        .layer(map_response(move |mut response: Response| {
            if response.status() == StatusCode::UNAUTHORIZED {
                response
                    .headers_mut()
                    .insert(WWW_AUTHENTICATE, challenge.clone());
            }
            async move { response }
        }))
}

fn rpc(id: Value, result: Value) -> Response {
    Json(json!({"jsonrpc":"2.0","id":id,"result":result})).into_response()
}

fn error(id: Value, code: i32, message: &str) -> Response {
    Json(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})).into_response()
}

fn tools() -> Value {
    // The device plugin uses readOnly. MCP clients expect annotations.
    let mut list: Vec<Value> = serde_json::from_str(TOOLS).expect("static tool definitions");
    for tool in &mut list {
        let read_only = tool.as_object_mut().expect("tool").remove("readOnly");
        tool["annotations"] = json!({"readOnlyHint":read_only});
    }
    json!({"tools":list})
}

async fn handle(
    State(state): State<AppState>,
    user: AuthUser,
    JsonBody(message): JsonBody<Message>,
) -> Response {
    let Some(id) = message.id else {
        return StatusCode::ACCEPTED.into_response();
    };
    if message.jsonrpc != "2.0" {
        return error(id, -32600, "Invalid Request");
    }
    match message.method.as_str() {
        "initialize" => rpc(
            id,
            json!({
                "protocolVersion":"2025-03-26","capabilities":{"tools":{}},
                "serverInfo":{"name":"habits","version":env!("CARGO_PKG_VERSION")}
            }),
        ),
        "ping" => rpc(id, json!({})),
        "tools/list" => rpc(id, tools()),
        "tools/call" => call_tool(state, user, id, message.params).await,
        _ => error(id, -32601, "Method not found"),
    }
}

async fn call_tool(state: AppState, user: AuthUser, id: Value, params: Value) -> Response {
    let Ok(call) = serde_json::from_value::<Call>(params) else {
        return error(id, -32602, "Invalid tool or arguments");
    };
    let Ok(_permit) = state.tool_slot.try_lock() else {
        return error(id, -32000, "Habits is busy. Try again.");
    };
    let result = tokio::time::timeout(
        DEADLINE,
        open_profile(&state, user.user_id, "Habits tool", |profile| {
            call.run(profile)
                .map_err(|message| HttpError::from(DomainError::validation(message)))
        }),
    )
    .await;
    match result {
        Ok(Ok(value)) => rpc(
            id,
            json!({"content":[{"type":"text","text":value.to_string()}]}),
        ),
        Ok(Err(HttpError::Auth(auth))) => {
            let message = if matches!(auth.error(), Some(AuthError::VaultClosed)) {
                "This account cannot be opened by the server."
            } else {
                "The account could not be opened."
            };
            // Keep RSAuth's error logging when returning a JSON-RPC response.
            let _ = (*auth).into_response();
            error(id, -32000, message)
        }
        Ok(Err(_)) => error(id, -32000, "Habits could not finish this tool call."),
        Err(_) => error(id, -32000, "The tool exceeded its time limit."),
    }
}

pub(super) async fn open_profile<T>(
    state: &AppState,
    user: UserId,
    reason: &'static str,
    read: impl FnOnce(&Profile) -> Result<T, HttpError>,
) -> Result<T, HttpError> {
    let vault = state.auth.vault();
    let before = vault.status(user).await?;
    let result = vault
        .open_for_job(user, reason, async |opened| {
            let mut tx = state.db.begin().await.map_err(|error| {
                DomainError::internal("api.tools.vault.transaction-failed", error)
            })?;
            let (_, retired) = state.auth.check_job_on(&mut tx, opened).await?;
            tx.commit().await.map_err(|error| {
                DomainError::internal("api.tools.vault.transaction-failed", error)
            })?;
            let keys = job_keys(opened.key(), retired)?;
            let profile = read_profile(state, user, &keys).await?;
            read(&profile)
        })
        .await?;
    if before != vault.status(user).await? {
        return Err(
            DomainError::conflict("Account access changed during the job.", "KEY_CHANGED").into(),
        );
    }
    Ok(result)
}

fn job_keys(
    account: &AccountKey,
    retired: Vec<rsauth::RetiredKey>,
) -> Result<BTreeMap<String, Keys>, HttpError> {
    let mut keys = BTreeMap::new();
    let kid = Kid::parse(account.kid().as_str()).map_err(|_| AuthError::VaultMissing)?;
    let mut next = Keys::new(DataKey::new(*account.bytes()), kid);
    let retired: BTreeMap<_, _> = retired
        .into_iter()
        .filter_map(|record| {
            let successor = record.next?;
            let next = successor.kid.as_str().to_owned();
            Some((
                next.clone(),
                RetiredKey {
                    kid: record.kid.as_str().to_owned(),
                    epoch: record.epoch,
                    next_kid: Some(next),
                    seal: Some(successor.seal.as_str().to_owned()),
                    wrap: Some(successor.wrap.as_str().to_owned()),
                },
            ))
        })
        .collect();
    loop {
        let id = next.kid().to_string();
        let older = retired
            .get(&id)
            .map(|record| next.open_retired(record))
            .transpose()
            .map_err(|error| DomainError::internal("tools.retired.invalid", error))?;
        if keys.insert(id, next).is_some() {
            return Err(DomainError::validation("The account key history is invalid.").into());
        }
        match older {
            Some(older) => next = older,
            None => return Ok(keys),
        }
    }
}

async fn read_profile(
    state: &AppState,
    owner: rsauth::UserId,
    keys: &BTreeMap<String, Keys>,
) -> Result<Profile, HttpError> {
    let mut snapshot = state.postgres_records.job_snapshot(owner.as_uuid()).await?;
    let mut profile = Profile::default();
    let mut cursor = 0;
    let mut bytes = 0;
    let mut count = 0;
    loop {
        let page = snapshot.next(cursor).await?;
        if page.is_empty() {
            break;
        }
        for (seq, kind, id, data) in page {
            let envelope: Envelope = serde_json::from_value(data)
                .map_err(|error| DomainError::internal("tools.envelope.invalid", error))?;
            bytes += envelope.sealed.len();
            count += 1;
            if bytes > MAX_ENCODED_BYTES || count > MAX_RECORDS {
                return Err(DomainError::business_rule(
                    "The account is too large for this tool.",
                    "TOOL_LIMIT",
                )
                .into());
            }
            let key = keys
                .get(&envelope.kid)
                .ok_or_else(|| DomainError::validation("A record uses an unavailable key."))?;
            profile
                .read(key, &kind, &id, &envelope)
                .map_err(|error| DomainError::internal("tools.record.invalid", error))?;
            cursor = seq;
        }
    }
    snapshot.finish().await?;
    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::helpers::testing::{app, send};
    use axum::body::Body;
    use axum::http::{Request, header::CONTENT_TYPE};

    #[tokio::test]
    async fn advertises_protected_resource() {
        let response = send(
            app().await,
            Request::post("/api/v1/mcp")
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .expect("request"),
        )
        .await;
        assert_eq!(response.status, StatusCode::UNAUTHORIZED);
        assert_eq!(
            response.headers[WWW_AUTHENTICATE],
            r#"Bearer resource_metadata="https://habits.example/.well-known/oauth-protected-resource/api/v1/mcp""#
        );
    }

    #[test]
    fn advertises_read_only_tools() {
        for tool in tools()["tools"].as_array().expect("tools") {
            assert_eq!(tool["annotations"]["readOnlyHint"], true);
            assert!(tool.get("readOnly").is_none());
        }
    }
}
