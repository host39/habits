//! HTTP server and one-shot maintenance commands.

use std::io::{self, Write};
use std::process::ExitCode;
use std::time::Duration;

use habits_api::AppConfig;
use habits_api::helpers::bootstrap::ApiContext;
use habits_api::helpers::serve::{Limits, serve as serve_app};
use habits_core::BoxError;
use habits_database::operations::migrate;
use habits_database::{DbConfig, Env};
use habits_middleware::auth_config;
use tokio::net::TcpListener;

#[tokio::main]
async fn main() -> Result<ExitCode, BoxError> {
    let mut args = std::env::args_os().skip(1);
    match (args.next(), args.next()) {
        (None, None) => Ok(run().await),
        (Some(command), None) if command == "migrate" => Ok(migrate::execute().await),
        (Some(command), None) if command == "reseal" => reseal().await,
        (Some(command), None) if command == "end-restored-access" => end_restored_access().await,
        _ => Err("usage: server [migrate | reseal | end-restored-access]".into()),
    }
}

async fn end_restored_access() -> Result<ExitCode, BoxError> {
    let db = habits_database::create_pool(&DbConfig::parse(&Env::load())?);
    if !rsauth::schema_status(&db).await?.is_current() {
        return Err("the restored database must match this image's RSAuth schema".into());
    }
    migrate::prepare(&db, false).await?;
    let mut tx = db.begin().await?;
    let report = rsauth::end_restored_access(&mut tx).await?;
    tx.commit().await?;
    db.close().await;
    writeln!(
        io::stdout(),
        "sessions={} tokens={} account_links={} unfinished={}",
        report.sessions,
        report.access_tokens,
        report.account_links,
        report.unfinished
    )?;
    Ok(ExitCode::SUCCESS)
}

async fn reseal() -> Result<ExitCode, BoxError> {
    let env = Env::load();
    let config = AppConfig::parse(&env)?;
    let auth = auth_config(env.as_ref())?;
    let encryption = auth
        .encryption()
        .ok_or("AUTH_ENCRYPTION_KEY is required for resealing")?;
    habits_logger::init(habits_logger::LoggerOptions {
        environment: config.environment,
        level: config.log_level,
    })?;
    let db = habits_database::create_pool(&config.db);
    migrate::prepare(&db, false).await?;
    let sealer = rsauth::sealer(encryption, "habits");

    // RSAuth can skip rows locked by a concurrent write. Retry those without spinning forever.
    for pass in 1..=10 {
        let report = rsauth::reseal(&db, &sealer, &[]).await?;
        writeln!(
            io::stdout(),
            "pass={pass} resealed={} unreadable={} remaining={}",
            report.resealed,
            report.unreadable,
            report.remaining
        )?;
        if report.finished() {
            return Ok(ExitCode::SUCCESS);
        }
        if report.unreadable != 0 {
            return Err("unreadable values remain; verify the current and previous keys".into());
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    Err(
        "values still need resealing; run server reseal again before removing the previous key"
            .into(),
    )
}

async fn run() -> ExitCode {
    let context = match ApiContext::create().await {
        Ok(context) => context,
        Err(error) => {
            #[expect(
                clippy::print_stderr,
                reason = "the logger is not installed yet, so stderr is the only output"
            )]
            {
                eprintln!("api.server.start.failed {error}");
            }
            return ExitCode::FAILURE;
        }
    };

    match serve(context).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!(error = %error, "api.server.failed");
            ExitCode::FAILURE
        }
    }
}

async fn serve(context: ApiContext) -> Result<(), BoxError> {
    let host = context.config.host.clone();
    let port = context.config.port;
    let listener = TcpListener::bind((host.as_str(), port)).await?;
    tracing::info!(
        host,
        port,
        environment = %context.config.environment,
        "api.server.listening"
    );

    let server = serve_app(listener, context.app.clone(), Limits::default(), shutdown());
    tokio::select! {
        result = server => result?,
        () = context.purge() => {}
    }

    context.drain_mail().await;
    context.db.close().await;
    tracing::info!("api.server.stopped");
    Ok(())
}

/// Resolves on Ctrl+C or SIGTERM so in-flight requests can finish.
async fn shutdown() {
    let interrupt = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                tracing::warn!(error = %error, "api.server.signal.unavailable");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = interrupt => tracing::info!(signal = "SIGINT", "api.server.shutdown"),
        () = terminate => tracing::info!(signal = "SIGTERM", "api.server.shutdown"),
    }
}
