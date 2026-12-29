//! One account lock covers sequence allocation through commit. Readers cannot
//! advance past an earlier uncommitted write by another device of that account.
mod sync;

use async_trait::async_trait;
use habits_core::records::{Push, RecordRepository, VaultVersion};
use habits_core::{DomainError, DomainResult};
use rsauth_core::VaultRepository;
use rsauth_postgres::SqlxVaultRepository;
use serde_json::Value;
use sqlx::{PgConnection, Postgres, Transaction};
use uuid::Uuid;

use crate::DbPool;

pub struct PostgresRecords {
    vaults: SqlxVaultRepository,
    pool: DbPool,
}

fn failure(error: sqlx::Error) -> DomainError {
    crate::client::failure("database.records.query.failed", error)
}

impl PostgresRecords {
    pub fn new(pool: DbPool) -> Self {
        Self {
            vaults: SqlxVaultRepository::new(pool.clone()),
            pool,
        }
    }

    /// Encrypted predecessors for the server job. The token caller has no session
    /// and must never be passed to the session-only vault service.
    pub async fn job_history(
        &self,
        owner: rsauth::UserId,
    ) -> rsauth::AuthResult<Vec<rsauth::RetiredKey>> {
        self.vaults.retired(owner).await
    }

    async fn begin(&self, owner: Uuid) -> DomainResult<Transaction<'_, Postgres>> {
        let mut tx = self.pool.begin().await.map_err(failure)?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,0))")
            .bind(owner)
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
        Ok(tx)
    }
}

#[derive(sqlx::FromRow)]
struct Stored {
    id: String,
    seq: i64,
    updated_at: i64,
    data: Option<Value>,
}

const RECORD_LIMIT: i64 = 50_000;
const LIMIT_MESSAGE: &str = "This account has reached its record limit.";

async fn room(db: &mut PgConnection, owner: Uuid) -> DomainResult<usize> {
    // At the limit we need no exact count. Both tables include their tombstones.
    let used: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM (
             SELECT 1 FROM habits WHERE owner_id=$1
             UNION ALL
             SELECT 1 FROM completions WHERE owner_id=$1
             LIMIT $2
         ) AS records",
    )
    .bind(owner)
    .bind(RECORD_LIMIT)
    .fetch_one(db)
    .await
    .map_err(failure)?;
    Ok((RECORD_LIMIT - used) as usize)
}

#[async_trait]
impl RecordRepository for PostgresRecords {
    async fn sync(
        &self,
        owner: Uuid,
        cursor: i64,
        push: Vec<Push>,
        vault: VaultVersion,
    ) -> DomainResult<Value> {
        let mut tx = self.begin(owner).await?;
        // Keep the admitted generation stable through the write. Rotation and start-over
        // change this row, so neither can commit in the middle of an exchange.
        let current: Option<(String, i64)> =
            sqlx::query_as("SELECT kid, epoch FROM auth.vaults WHERE user_id = $1 FOR SHARE")
                .bind(owner)
                .fetch_optional(&mut *tx)
                .await
                .map_err(failure)?;
        if current != Some((vault.kid, vault.epoch)) {
            return Err(DomainError::conflict(
                "The encryption key was replaced. Reload the account and try again.",
                "ENCRYPTION_KEY_REPLACED",
            ));
        }
        let result = sync::exchange(&mut tx, owner, cursor, push).await?;
        tx.commit().await.map_err(failure)?;
        Ok(result)
    }
}

/// A consistent read of one account for a bounded, authorized server job.
pub struct JobSnapshot<'a> {
    tx: Transaction<'a, Postgres>,
    owner: Uuid,
}

impl PostgresRecords {
    pub async fn job_snapshot(&self, owner: Uuid) -> DomainResult<JobSnapshot<'_>> {
        let mut tx = self.pool.begin().await.map_err(failure)?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
        Ok(JobSnapshot { tx, owner })
    }
}

impl JobSnapshot<'_> {
    pub async fn next(&mut self, after: i64) -> DomainResult<Vec<(i64, String, String, Value)>> {
        sqlx::query_as(
            "SELECT seq,kind,id,data FROM (
                (SELECT seq,'habits' AS kind,id,data FROM habits
                 WHERE owner_id=$1 AND seq>$2 AND data IS NOT NULL ORDER BY seq LIMIT 128)
                UNION ALL
                (SELECT seq,'completions' AS kind,id,data FROM completions
                 WHERE owner_id=$1 AND seq>$2 AND data IS NOT NULL ORDER BY seq LIMIT 128)
            ) records ORDER BY seq LIMIT 128",
        )
        .bind(self.owner)
        .bind(after)
        .fetch_all(&mut *self.tx)
        .await
        .map_err(failure)
    }

    pub async fn finish(self) -> DomainResult<()> {
        self.tx.commit().await.map_err(failure)
    }
}
