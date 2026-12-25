//! RSAuth configuration and the verified identity passed to Habits handlers.

use std::collections::HashMap;

use async_trait::async_trait;
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use habits_core::records::{VaultVersion, Vaults};
use habits_core::{DomainError, DomainResult};
pub use rsauth::opaque::generate_setup;
use rsauth::{AuthConfig, AuthError, AuthMethod, AuthUser, ConfigError, UserId, admit};
pub use rsauth::{HttpError as AuthRejection, RsAuth};
use uuid::Uuid;

use crate::HttpError;

/// Keep startup secrets explicit and only enable the account methods Habits supports.
pub fn auth_config(env: &HashMap<String, String>) -> Result<AuthConfig, ConfigError> {
    let config = AuthConfig::parse(env)?;
    let mut fields = Vec::new();
    // Without a configured token RSAuth generates one and writes it to the startup log.
    if config.setup_token().is_none() {
        fields.push("AUTH_SETUP_TOKEN");
    }
    if config.encryption().is_none() {
        fields.push("AUTH_ENCRYPTION_KEY");
    }
    if config.methods() != [AuthMethod::Password] {
        fields.push("AUTH_METHODS");
    }
    if config.mfa().is_some() {
        fields.push("AUTH_MFA");
    }
    if config.access_tokens() {
        fields.push("AUTH_ACCESS_TOKENS");
    }
    if fields.is_empty() {
        Ok(config)
    } else {
        Err(ConfigError::new(fields))
    }
}

impl From<AuthError> for HttpError {
    fn from(error: AuthError) -> Self {
        Self::Auth(Box::new(error.into()))
    }
}

/// Asks RSAuth which key an account's records use.
pub struct AccountVaults(RsAuth);

impl AccountVaults {
    pub fn new(auth: RsAuth) -> Self {
        Self(auth)
    }
}

#[async_trait]
impl Vaults for AccountVaults {
    async fn admit(&self, owner: Uuid, keys: &[Option<&str>]) -> DomainResult<VaultVersion> {
        let status = self
            .0
            .vault()
            .status(UserId::from(owner))
            .await
            .map_err(|error| DomainError::internal("middleware.vault.read.failed", error))?;
        for key in keys {
            admit(status.as_ref(), *key)
                .map_err(|refusal| DomainError::conflict(refusal.to_string(), refusal.code()))?;
        }
        let status = status.ok_or_else(|| {
            DomainError::conflict(
                "Set up the account's key before syncing.",
                "ENCRYPTION_NOT_SET_UP",
            )
        })?;
        Ok(VaultVersion {
            kid: status.kid.as_str().to_owned(),
            epoch: status.epoch,
        })
    }
}

/// Account identity reloaded by the RSAuth guard for this request.
#[derive(Debug)]
pub struct Actor {
    pub id: Uuid,
}

impl<S: Send + Sync> FromRequestParts<S> for Actor {
    type Rejection = HttpError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let user = AuthUser::from_request_parts(parts, state)
            .await
            .map_err(|error| HttpError::Auth(Box::new(error)))?;
        Ok(Self {
            id: user.user_id.as_uuid(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::http::{StatusCode, header::WWW_AUTHENTICATE};
    use axum::response::IntoResponse;
    use rsauth::{Principal, Role, SessionId, Username};

    #[test]
    fn requires_secrets_and_rejects_unused_features() {
        let mut env = HashMap::from([
            ("AUTH_OPAQUE_SETUP".to_owned(), generate_setup()),
            (
                "AUTH_PUBLIC_URL".to_owned(),
                "https://habits.example".to_owned(),
            ),
        ]);
        let error = auth_config(&env).expect_err("missing setup token and encryption key");
        assert_eq!(error.fields, ["AUTH_SETUP_TOKEN", "AUTH_ENCRYPTION_KEY"]);
        env.insert("AUTH_SETUP_TOKEN".into(), "test-only-setup-token".into());
        env.insert(
            "AUTH_ENCRYPTION_KEY".into(),
            rsauth::base64url::encode(&[7; 32]),
        );
        auth_config(&env).expect("valid password configuration");
        env.insert("AUTH_ACCESS_TOKENS".into(), "true".into());
        assert_eq!(
            auth_config(&env)
                .expect_err("access tokens are unsupported")
                .fields,
            ["AUTH_ACCESS_TOKENS"]
        );
    }

    #[tokio::test]
    async fn extracts_only_the_guarded_account() {
        let (mut parts, _) = axum::http::Request::new(()).into_parts();
        let rejection = Actor::from_request_parts(&mut parts, &())
            .await
            .expect_err("guard required");
        assert_eq!(
            rejection.into_response().status(),
            StatusCode::INTERNAL_SERVER_ERROR
        );
        let id = UserId::generate();
        parts.extensions.insert(AuthUser::new(Principal::new(
            id,
            Username::new("test_user").expect("username"),
            Role::User,
            SessionId::generate(),
        )));
        let actor = Actor::from_request_parts(&mut parts, &())
            .await
            .expect("actor");
        assert_eq!(actor.id, id.as_uuid());
    }

    #[test]
    fn preserves_the_provider_challenge() {
        let response = HttpError::from(AuthError::Unauthorized).into_response();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        assert_eq!(response.headers()[WWW_AUTHENTICATE], "Bearer");
    }
}
