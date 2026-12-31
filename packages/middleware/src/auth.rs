//! RSAuth configuration and the verified identity passed to Habits handlers.

use std::collections::HashMap;

use async_trait::async_trait;
use axum::extract::{FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderName, HeaderValue};
use axum::middleware::Next;
use axum::response::Response;
use habits_core::records::{VaultVersion, Vaults};
use habits_core::{DomainError, DomainResult};
pub use rsauth::opaque::generate_setup;
use rsauth::smtp::SmtpConfig;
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
    if !config.enabled(AuthMethod::Password)
        || config.methods().iter().any(|method| {
            !matches!(
                method,
                AuthMethod::Password | AuthMethod::Email | AuthMethod::Passkey
            )
        })
    {
        fields.push("AUTH_METHODS");
    }
    if let Some(email) = config.email() {
        // The hosted app only redeems links on its own trusted origin.
        let origin = config.public_url();
        if email.link_url() != format!("{origin}/auth/email") {
            fields.push("AUTH_EMAIL_LINK_URL");
        }
        if email
            .recovery_url()
            .is_some_and(|url| url != format!("{origin}/auth/recover"))
        {
            fields.push("AUTH_PASSWORD_RECOVERY_URL");
        }
        if email.new_accounts().allowed() {
            fields.push("AUTH_EMAIL_NEW_ACCOUNTS");
        }
    }
    if config
        .mfa()
        .and_then(|mfa| mfa.webauthn())
        .is_some_and(|keys| {
            !keys
                .origins()
                .iter()
                .any(|origin| origin == config.public_url())
        })
    {
        fields.push("AUTH_WEBAUTHN_ORIGINS");
    }
    if fields.is_empty() {
        Ok(config)
    } else {
        Err(ConfigError::new(fields))
    }
}

/// Mail must reach a mailbox. Only local development may opt into a plain SMTP connection.
pub fn smtp_config(
    env: &HashMap<String, String>,
    config: &AuthConfig,
    local: bool,
) -> Result<Option<SmtpConfig>, ConfigError> {
    let smtp = SmtpConfig::parse(env)?;
    if smtp.as_ref().is_some_and(SmtpConfig::logs) {
        return Err(ConfigError::new(vec!["AUTH_SMTP_LOG"]));
    }
    if !local
        && env.get("AUTH_SMTP_ALLOW_PLAIN").is_some_and(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "true" | "1" | "yes" | "on"
            )
        })
    {
        return Err(ConfigError::new(vec!["AUTH_SMTP_ALLOW_PLAIN"]));
    }
    if config.email().is_some() && smtp.is_none() {
        return Err(ConfigError::new(vec!["AUTH_SMTP_URL", "AUTH_SMTP_FROM"]));
    }
    Ok(smtp)
}

pub const ACCOUNT_ORIGIN: HeaderName = HeaderName::from_static("habits-account-origin");

/// The provider's setup body advertises methods. Clients also need the configured
/// origin to check a mail landing page before sending any proof to the API.
pub async fn account_origin(
    State(origin): State<HeaderValue>,
    request: Request,
    next: Next,
) -> Response {
    let setup = request.uri().path() == "/api/auth/setup";
    let mut response = next.run(request).await;
    if setup && response.status().is_success() {
        response.headers_mut().insert(ACCOUNT_ORIGIN, origin);
    }
    response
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
            ("AUTH_OPAQUE_KEY".to_owned(), generate_setup()),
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
        assert!(
            auth_config(&env)
                .expect("connector configuration")
                .access_tokens()
        );
    }

    fn mail_env() -> HashMap<String, String> {
        HashMap::from([
            ("AUTH_OPAQUE_KEY".into(), generate_setup()),
            ("AUTH_PUBLIC_URL".into(), "https://habits.example".into()),
            ("AUTH_SETUP_TOKEN".into(), "test-only-setup-token".into()),
            (
                "AUTH_ENCRYPTION_KEY".into(),
                rsauth::base64url::encode(&[7; 32]),
            ),
            ("AUTH_METHODS".into(), "password,email".into()),
            (
                "AUTH_EMAIL_LINK_URL".into(),
                "https://habits.example/auth/email".into(),
            ),
            (
                "AUTH_PASSWORD_RECOVERY_URL".into(),
                "https://habits.example/auth/recover".into(),
            ),
            (
                "AUTH_EMAIL_SECRET".into(),
                rsauth::base64url::encode(&(0..32).collect::<Vec<u8>>()),
            ),
        ])
    }

    #[test]
    fn recovery_requires_trusted_pages_and_existing_accounts() {
        let mut env = mail_env();
        assert!(auth_config(&env).expect("configured recovery").recovery());
        env.remove("AUTH_PASSWORD_RECOVERY_URL");
        assert!(
            !auth_config(&env)
                .expect("email without recovery")
                .recovery()
        );
        for (field, value) in [
            ("AUTH_EMAIL_LINK_URL", "https://other.example/auth/email"),
            (
                "AUTH_PASSWORD_RECOVERY_URL",
                "https://other.example/auth/recover",
            ),
            (
                "AUTH_PASSWORD_RECOVERY_URL",
                "https://habits.example/auth/email",
            ),
            ("AUTH_EMAIL_NEW_ACCOUNTS", "open"),
        ] {
            let mut env = mail_env();
            env.insert(field.into(), value.into());
            assert_eq!(
                auth_config(&env)
                    .expect_err("unsupported configuration")
                    .fields,
                [field]
            );
        }
    }

    #[test]
    fn requires_a_real_mailer_and_limits_plain_smtp_to_local() {
        let mut env = mail_env();
        let provider = auth_config(&env).expect("provider");
        assert!(smtp_config(&env, &provider, true).is_err());
        env.insert("AUTH_SMTP_FROM".into(), "sender@example.org".into());
        env.insert("AUTH_SMTP_LOG".into(), "true".into());
        assert_eq!(
            smtp_config(&env, &provider, true)
                .expect_err("no mail logging")
                .fields,
            ["AUTH_SMTP_LOG"]
        );
        env.remove("AUTH_SMTP_LOG");
        env.insert("AUTH_SMTP_URL".into(), "smtps://mail.example.org".into());
        assert!(
            smtp_config(&env, &provider, false)
                .expect("secure SMTP")
                .is_some()
        );
        env.insert("AUTH_SMTP_ALLOW_PLAIN".into(), "false".into());
        assert!(
            smtp_config(&env, &provider, false)
                .expect("TLS required")
                .is_some()
        );
        for value in ["true", "1", "Yes", " on ", "invalid"] {
            env.insert("AUTH_SMTP_ALLOW_PLAIN".into(), value.into());
            assert_eq!(
                smtp_config(&env, &provider, false)
                    .expect_err("invalid in production")
                    .fields,
                ["AUTH_SMTP_ALLOW_PLAIN"]
            );
        }
        env.insert("AUTH_SMTP_URL".into(), "smtp://127.0.0.1:2525".into());
        env.insert("AUTH_SMTP_ALLOW_PLAIN".into(), "true".into());
        assert!(
            smtp_config(&env, &provider, true)
                .expect("local mailbox")
                .is_some()
        );
        assert!(smtp_config(&env, &provider, false).is_err());
    }

    #[test]
    fn accepts_required_authenticator_enrollment() {
        let mut env = mail_env();
        env.insert("AUTH_MFA".into(), "true".into());
        env.insert("AUTH_MFA_KEY".into(), rsauth::base64url::encode(&[9; 32]));
        env.insert("AUTH_MFA_ADMIN_RESET".into(), "true".into());
        assert!(
            auth_config(&env)
                .expect("optional MFA")
                .mfa()
                .expect("enabled")
                .admin_reset()
        );
        env.insert("AUTH_MFA_REQUIRED_ROLES".into(), "administrator".into());
        let provider = auth_config(&env).expect("required MFA");
        assert!(
            provider
                .mfa()
                .expect("enabled")
                .required_roles()
                .contains(&Role::Administrator)
        );
    }

    #[test]
    fn passkeys_require_an_origin_for_the_habits_portal() {
        let mut env = mail_env();
        env.extend([
            ("AUTH_METHODS".into(), "password,email,passkey".into()),
            ("AUTH_MFA".into(), "true".into()),
            ("AUTH_MFA_KEY".into(), rsauth::base64url::encode(&[9; 32])),
            ("AUTH_MFA_WEBAUTHN".into(), "true".into()),
            ("AUTH_WEBAUTHN_RP_ID".into(), "habits.example".into()),
            (
                "AUTH_WEBAUTHN_ORIGINS".into(),
                "https://habits.example".into(),
            ),
        ]);
        assert!(
            auth_config(&env)
                .expect("trusted portal")
                .enabled(AuthMethod::Passkey)
        );
        env.insert(
            "AUTH_WEBAUTHN_ORIGINS".into(),
            "https://test.habits.example".into(),
        );
        assert_eq!(
            auth_config(&env).expect_err("portal origin missing").fields,
            ["AUTH_WEBAUTHN_ORIGINS"]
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
