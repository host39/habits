use std::process::ExitCode;

use habits_core::BoxError;

use crate::config::{connect_options, pool_options};
use crate::operations::{migrate, readonly, start};
use crate::{DbConfig, Env, ReadonlyConfig};

/// Manual migration and optional readonly grants for both command-line entrypoints.
pub async fn execute() -> ExitCode {
    let env = Env::load();
    if let Err(error) = start(&env) {
        #[expect(
            clippy::print_stderr,
            reason = "the logger is not installed yet, so stderr is the only output"
        )]
        {
            eprintln!("database.migrate.start.failed {error}");
        }
        return ExitCode::FAILURE;
    }

    match run(&env).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => {
            tracing::error!("database.migrate.failed");
            ExitCode::FAILURE
        }
    }
}

async fn run(env: &Env) -> Result<(), BoxError> {
    let config = DbConfig::parse(env)?;
    let readonly_config = ReadonlyConfig::parse(env, &config.database)?;
    let pool = pool_options(&config)
        .max_connections(1)
        .connect_with(connect_options(&config))
        .await?;

    let result = async {
        migrate::prepare(&pool, true).await?;

        match readonly_config {
            Some(readonly_config) => {
                readonly::grant(&pool, &config.database, &readonly_config)
                    .await
                    .map_err(|error| {
                        tracing::error!(reason = %error, "database.readonly.grant.failed");
                        error
                    })?;
                tracing::info!(role = readonly_config.username, "database.readonly.granted");
            }
            None => tracing::info!("database.readonly.skipped"),
        }
        Ok::<(), BoxError>(())
    }
    .await;

    pool.close().await;
    result
}
