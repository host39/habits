//! Public OAuth clients for one resource. RSAuth owns account checks, token
//! storage and revocation. A pending code holds no session or access token.
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use axum::extract::{DefaultBodyLimit, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Extension, Form, Json, Router};
use habits_core::DomainError;
use habits_middleware::{HttpError, JsonBody, RsAuth};
use rsauth::{AuthError, AuthUser, NewAccessToken, Principal, Scope, base64url};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;
use url::Url;
use uuid::Uuid;

use crate::AppState;

const SCOPE: &str = "habits.read";
const LIFETIME: Duration = Duration::from_secs(120);
const MAX_PENDING: usize = 1024;

struct Grant {
    created: Instant,
    user: Principal,
    client: String,
    redirect: String,
    name: String,
    challenge: String,
}

type Codes = Arc<Mutex<HashMap<String, Grant>>>;

pub fn router(auth: &RsAuth) -> Router<AppState> {
    Router::new()
        .route("/api/v1/oauth/authorize", post(approve).layer(auth.guard()))
        .route(
            "/.well-known/oauth-protected-resource/api/v1/mcp",
            get(resource),
        )
        .route("/.well-known/oauth-protected-resource", get(resource))
        .route("/.well-known/oauth-authorization-server", get(metadata))
        .route("/api/oauth/register", post(register))
        .route("/api/oauth/token", post(exchange))
        .layer(DefaultBodyLimit::max(16 * 1024))
        .layer(Extension(Codes::default()))
}

async fn resource(State(state): State<AppState>) -> Json<Value> {
    let issuer = state.auth.config().public_url();
    Json(json!({
        "resource":format!("{issuer}/api/v1/mcp"),
        "authorization_servers":[issuer],
        "scopes_supported":[SCOPE],
        "bearer_methods_supported":["header"]
    }))
}

async fn metadata(State(state): State<AppState>) -> Json<Value> {
    let issuer = state.auth.config().public_url();
    Json(json!({
        "issuer":issuer,
        "authorization_endpoint":format!("{issuer}/authorize"),
        "registration_endpoint":format!("{issuer}/api/oauth/register"),
        "token_endpoint":format!("{issuer}/api/oauth/token"),
        "response_types_supported":["code"],
        "grant_types_supported":["authorization_code"],
        "token_endpoint_auth_methods_supported":["none"],
        "code_challenge_methods_supported":["S256"],
        "authorization_response_iss_parameter_supported":true,
        "scopes_supported":[SCOPE]
    }))
}

#[derive(Deserialize)]
struct Registration {
    redirect_uris: Vec<String>,
    token_endpoint_auth_method: Option<String>,
}

fn callback(uri: &str) -> Option<Url> {
    let url = Url::parse(uri).ok()?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    let secure = url.scheme() == "https" || (local && url.scheme() == "http");
    (secure
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && uri.len() <= 1024
        && !url
            .query_pairs()
            .any(|(key, _)| matches!(&*key, "code" | "state" | "iss" | "error")))
    .then_some(url)
}

type Refusal = (StatusCode, Json<Value>);
fn refuse(error: &str) -> Refusal {
    (StatusCode::BAD_REQUEST, Json(json!({"error":error})))
}

// A public client ID encodes its registered redirects, as in Taskies. It
// confers no trust. Consent always names the callback origin, never a label
// supplied by the app. A different registration means a different client ID.
async fn register(Json(request): Json<Registration>) -> Result<(StatusCode, Json<Value>), Refusal> {
    let redirects = request.redirect_uris;
    if request
        .token_endpoint_auth_method
        .is_some_and(|method| method != "none")
    {
        return Err(refuse("invalid_client_metadata"));
    }
    if !(1..=5).contains(&redirects.len()) || redirects.iter().any(|uri| callback(uri).is_none()) {
        return Err(refuse("invalid_redirect_uri"));
    }
    let id = base64url::encode(json!(redirects).to_string().as_bytes());
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "client_id":id, "redirect_uris":redirects, "token_endpoint_auth_method":"none",
            "grant_types":["authorization_code"], "response_types":["code"], "scope":SCOPE
        })),
    ))
}

#[derive(Deserialize)]
struct Authorization {
    client_id: String,
    response_type: String,
    redirect_uri: String,
    resource: String,
    scope: Option<String>,
    state: Option<String>,
    #[serde(default)]
    decline: bool,
    code_challenge_method: String,
    code_challenge: String,
}

impl Authorization {
    fn validate(&self, issuer: &str) -> Option<Url> {
        let registration = base64url::decode(&self.client_id)?;
        let redirects: Vec<String> = serde_json::from_slice(&registration).ok()?;
        if self.response_type != "code"
            || self.resource != format!("{issuer}/api/v1/mcp")
            || self.scope.as_deref().is_some_and(|scope| scope != SCOPE)
            || self.code_challenge_method != "S256"
            || base64url::decode(&self.code_challenge)?.len() != 32
            || !(1..=5).contains(&redirects.len())
            || !redirects.contains(&self.redirect_uri)
        {
            return None;
        }
        callback(&self.redirect_uri)
    }
}

async fn approve(
    State(state): State<AppState>,
    Extension(codes): Extension<Codes>,
    user: AuthUser,
    JsonBody(input): JsonBody<Authorization>,
) -> Result<Json<Value>, HttpError> {
    let config = state.auth.config();
    let issuer = config.public_url();
    let mut redirect = input
        .validate(issuer)
        .ok_or_else(|| DomainError::validation("The app sent an invalid connection request."))?;
    redirect.query_pairs_mut().append_pair("iss", issuer);
    if let Some(value) = &input.state {
        redirect.query_pairs_mut().append_pair("state", value);
    }
    if input.decline {
        redirect
            .query_pairs_mut()
            .append_pair("error", "access_denied");
        return Ok(Json(json!({"redirect":redirect.as_str()})));
    }
    let now = SystemTime::now()
        .try_into()
        .map_err(|_| AuthError::ReauthRequired)?;
    if !user.signed_in_within(config.recent_sign_in(), now) {
        return Err(AuthError::ReauthRequired.into());
    }
    if !state.auth.vault().get(&user).await?.server_can_open() {
        return Err(AuthError::VaultClosed.into());
    }
    let mut pending = codes.lock().await;
    pending.retain(|_, grant| grant.created.elapsed() < LIFETIME);
    if pending.len() >= MAX_PENDING {
        return Err(DomainError::business_rule("Please try again in two minutes.", "BUSY").into());
    }
    let code = Uuid::new_v4().simple().to_string();
    pending.insert(
        code.clone(),
        Grant {
            created: Instant::now(),
            user: user.into_principal(),
            client: input.client_id,
            name: redirect
                .origin()
                .ascii_serialization()
                .chars()
                .take(64)
                .collect(),
            redirect: input.redirect_uri,
            challenge: input.code_challenge,
        },
    );
    redirect.query_pairs_mut().append_pair("code", &code);
    Ok(Json(json!({"redirect":redirect.as_str()})))
}

#[derive(Deserialize)]
struct Exchange {
    grant_type: String,
    code: String,
    code_verifier: String,
    client_id: String,
    redirect_uri: String,
    resource: String,
}

impl Grant {
    fn admits(&self, input: &Exchange, issuer: &str) -> bool {
        let verifier = &input.code_verifier;
        self.created.elapsed() < LIFETIME
            && input.client_id == self.client
            && input.redirect_uri == self.redirect
            && input.resource == format!("{issuer}/api/v1/mcp")
            && (43..=128).contains(&verifier.len())
            && verifier
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-._~".contains(&byte))
            && base64url::encode(&Sha256::digest(verifier.as_bytes())) == self.challenge
    }
}

async fn exchange(
    State(state): State<AppState>,
    Extension(codes): Extension<Codes>,
    Form(input): Form<Exchange>,
) -> Result<Json<Value>, Refusal> {
    if input.grant_type != "authorization_code" {
        return Err(refuse("unsupported_grant_type"));
    }
    let config = state.auth.config();
    let grant = codes
        .lock()
        .await
        .remove(&input.code)
        .filter(|grant| grant.admits(&input, config.public_url()))
        .ok_or_else(|| refuse("invalid_grant"))?;
    let service = state
        .auth
        .access_tokens()
        .ok_or_else(|| refuse("invalid_grant"))?;
    let days = config.access_token_max().as_hours().min(30 * 24) as u32 / 24;
    let token = service
        .create(
            &grant.user,
            NewAccessToken::new(grant.name, vec![Scope::Read], days),
        )
        .await
        .map_err(|_| refuse("invalid_grant"))?;
    Ok(Json(
        json!({"token_type":"Bearer","access_token":token.token.expose(),
        "scope":SCOPE,"expires_in":days*86400}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rsauth::{Role, SessionId, UserId, Username};

    const ISSUER: &str = "https://habits.example";
    const CALLBACK: &str = "https://client.example/oauth/return";
    // RFC 7636, appendix B.
    const CHALLENGE: &str = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    #[test]
    fn only_registered_callbacks_and_read_scope() {
        for uri in [
            "http://client.example/callback",
            "https://user@client.example/callback",
            "https://client.example/callback#fragment",
            "https://client.example/callback?code=old",
            "file:///tmp/callback",
        ] {
            assert!(callback(uri).is_none());
        }
        let mut input = Authorization {
            client_id: base64url::encode(json!([CALLBACK]).to_string().as_bytes()),
            response_type: "code".into(),
            redirect_uri: CALLBACK.into(),
            resource: format!("{ISSUER}/api/v1/mcp"),
            scope: Some(SCOPE.into()),
            state: None,
            decline: false,
            code_challenge_method: "S256".into(),
            code_challenge: CHALLENGE.into(),
        };
        assert!(input.validate(ISSUER).is_some());
        input.decline = true;
        input.redirect_uri.push_str("/another");
        assert!(input.validate(ISSUER).is_none());
        input.redirect_uri = CALLBACK.into();
        input.scope = Some("habits.write".into());
        assert!(input.validate(ISSUER).is_none());
        input.scope = Some(SCOPE.into());
        input.code_challenge_method = "plain".into();
        assert!(input.validate(ISSUER).is_none());
    }

    #[test]
    fn exchange_requires_the_same_client_resource_callback_and_proof() {
        let mut grant = Grant {
            created: Instant::now(),
            user: Principal::new(
                UserId::generate(),
                Username::new("tester").expect("user"),
                Role::User,
                SessionId::generate(),
            ),
            client: "app".into(),
            redirect: CALLBACK.into(),
            name: "test".into(),
            challenge: CHALLENGE.into(),
        };
        let request = || Exchange {
            grant_type: "authorization_code".into(),
            code: "once".into(),
            code_verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into(),
            client_id: "app".into(),
            redirect_uri: CALLBACK.into(),
            resource: format!("{ISSUER}/api/v1/mcp"),
        };
        assert!(grant.admits(&request(), ISSUER));
        for other in [
            Exchange {
                client_id: "other".into(),
                ..request()
            },
            Exchange {
                redirect_uri: format!("{CALLBACK}/other"),
                ..request()
            },
            Exchange {
                resource: format!("{ISSUER}/api/v1/sync"),
                ..request()
            },
            Exchange {
                code_verifier: "a".repeat(43),
                ..request()
            },
        ] {
            assert!(!grant.admits(&other, ISSUER));
        }
        grant.created -= LIFETIME;
        assert!(!grant.admits(&request(), ISSUER));
    }
}
