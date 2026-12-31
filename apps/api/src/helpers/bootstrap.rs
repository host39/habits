//! Composition root: parse configuration, install the logger, create the database pool, prepare the
//! schema, and build the app. Every entrypoint starts here.

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use habits_core::BoxError;
use habits_database::operations::migrate;
use habits_database::{DbPool, Env};
use habits_logger::LoggerOptions;
use habits_middleware::auth::smtp_config;
use habits_middleware::{RsAuth, auth_config};
use rsauth::smtp::SmtpMailer;

use crate::config::AppConfig;
use crate::{AppDependencies, create_app};

pub struct ApiContext {
    pub config: AppConfig,
    pub app: Router,
    pub db: DbPool,
    auth: RsAuth,
}

impl ApiContext {
    /// Builds the context from the process environment. Must run inside a Tokio runtime.
    pub async fn create() -> Result<Self, BoxError> {
        let env = Env::load();
        let config = AppConfig::parse(&env)?;
        habits_logger::init(LoggerOptions {
            environment: config.environment,
            level: config.log_level,
        })?;

        let provider = auth_config(env.as_ref())?;
        let smtp = smtp_config(env.as_ref(), &provider, config.environment.is_local())?;
        let db = habits_database::create_pool(&config.db);
        migrate::prepare(&db, config.auto_migrate).await?;
        let mut builder = RsAuth::builder()
            .config(provider)
            .pool(db.clone())
            .clients_show_recovery_key();
        if let Some(smtp) = smtp {
            builder = builder.mailer(Arc::new(SmtpMailer::start(&smtp).await?));
        }
        let auth = builder.build().await?;
        let app = create_app(AppDependencies {
            config: config.clone(),
            db: db.clone(),
            auth: auth.clone(),
        });

        Ok(Self {
            config,
            app,
            db,
            auth,
        })
    }

    pub async fn drain_mail(&self) {
        if !self.auth.drain(Duration::from_secs(10)).await {
            tracing::warn!("api.mail.drain-timeout");
        }
    }

    /// One cleanup at a time, only while the long-running server is serving.
    pub async fn purge(&self) {
        loop {
            tokio::time::sleep(Duration::from_secs(3600)).await;
            let purge = self.auth.service().purge();
            match tokio::time::timeout(Duration::from_secs(30), purge).await {
                Ok(Ok(_)) => {}
                Ok(Err(error)) => tracing::warn!(error = %error, "api.sessions.purge-failed"),
                Err(_) => tracing::warn!("api.sessions.purge-timeout"),
            }
        }
    }
}
