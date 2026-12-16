//! Composition root: parse configuration, install the logger, create the database pool, and
//! build the app. Every entrypoint starts here.

use std::time::Duration;

use axum::Router;
use habits_core::BoxError;
use habits_database::{DbPool, Env};
use habits_logger::LoggerOptions;
use habits_middleware::{RsAuth, auth_config};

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

        let db = habits_database::create_pool(&config.db);
        let auth = RsAuth::builder()
            .config(auth_config(env.as_ref())?)
            .pool(db.clone())
            .build()
            .await?;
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

    /// Releases resources. Call once the server has stopped accepting requests.
    pub async fn close(self) {
        habits_database::close(&self.db).await;
    }
}
