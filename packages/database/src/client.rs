use std::time::Duration;

use habits_core::{DomainError, DomainResult};

use crate::config::{connect_options, pool_options};
use crate::types::{DbConfig, DbPool};

/// Readiness checks give up after this long so a down database cannot stall the probe.
const PING_TIMEOUT: Duration = Duration::from_secs(3);

/// Connections open on first use, including the server's startup schema check.
pub fn create_pool(config: &DbConfig) -> DbPool {
    // Leave room inside the HTTP deadline for pool acquisition and the response.
    let options = connect_options(config).options([("statement_timeout", "20s")]);
    pool_options(config).connect_lazy_with(options)
}

/// RSAuth renders its own database errors. Wait before entering its routes only when the
/// pool is already full, and never hold a connection while the handler runs.
pub async fn wait_for_capacity(pool: &DbPool) -> DomainResult<()> {
    if pool.size() == pool.options().get_max_connections() && pool.num_idle() == 0 {
        pool.acquire()
            .await
            .map_err(|error| failure("database.acquire.failed", error))?;
    }
    Ok(())
}

pub(crate) fn failure(key: &'static str, error: sqlx::Error) -> DomainError {
    match error {
        sqlx::Error::PoolTimedOut => DomainError::Unavailable,
        other => DomainError::internal(key, other),
    }
}

/// `true` when the database answers `SELECT 1` in time.
pub async fn ping(pool: &DbPool) -> bool {
    let query = sqlx::query("SELECT 1").execute(pool);
    matches!(tokio::time::timeout(PING_TIMEOUT, query).await, Ok(Ok(_)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_pool_timeout_reports_capacity_exhaustion() {
        let key = "database.acquire.failed";
        assert!(matches!(
            failure(key, sqlx::Error::PoolTimedOut),
            DomainError::Unavailable
        ));
        assert!(matches!(
            failure(key, sqlx::Error::PoolClosed),
            DomainError::Internal { .. }
        ));
    }
}
