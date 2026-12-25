//! One account lock covers sequence allocation through commit. Readers cannot
//! advance past an earlier uncommitted write by another device of that account.
mod sync;

use async_trait::async_trait;
use habits_core::records::{CivilDay, HabitSummary, Push, RecordRepository};
use habits_core::{DomainError, DomainResult};
use habits_domain::{Date, Tracker};
use serde_json::Value;
use sqlx::{PgConnection, Postgres, Transaction};
use uuid::Uuid;

use crate::DbPool;

pub struct PostgresRecords {
    pool: DbPool,
}

fn failure(error: sqlx::Error) -> DomainError {
    DomainError::internal("database.records.query.failed", error)
}

impl PostgresRecords {
    pub fn new(pool: DbPool) -> Self {
        Self { pool }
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
    habit_id: Option<String>,
}

async fn current(
    db: &mut PgConnection,
    owner: Uuid,
    event: bool,
    id: &str,
) -> DomainResult<Option<Stored>> {
    let query = if event {
        "SELECT id,seq,updated_at,data,habit_id FROM completions WHERE owner_id=$1 AND id=$2"
    } else {
        "SELECT id,seq,updated_at,data,NULL::text AS habit_id FROM habits WHERE owner_id=$1 AND id=$2"
    };
    sqlx::query_as(query)
        .bind(owner)
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(failure)
}

async fn live(db: &mut PgConnection, owner: Uuid, id: &str) -> DomainResult<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM habits WHERE owner_id=$1 AND id=$2 AND data IS NOT NULL)",
    )
    .bind(owner)
    .bind(id)
    .fetch_one(db)
    .await
    .map_err(failure)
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

/// Delete events as tombstones too, so every device learns about a deleted habit.
async fn persist(
    db: &mut PgConnection,
    owner: Uuid,
    event: bool,
    id: &str,
    data: Option<&Value>,
    time: i64,
) -> DomainResult<i64> {
    if event {
        return sqlx::query_scalar(
            "INSERT INTO completions(owner_id,id,data,updated_at) VALUES($1,$2,$3,$4)
             ON CONFLICT(owner_id,id) DO UPDATE SET seq=EXCLUDED.seq,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
             RETURNING seq",
        )
        .bind(owner)
        .bind(id)
        .bind(data)
        .bind(time)
        .fetch_one(db)
        .await
        .map_err(failure);
    }
    if data.is_none() {
        sqlx::query(
            "UPDATE completions SET data=NULL,seq=nextval('habit_changes'),updated_at=$3
             WHERE owner_id=$1 AND habit_id=$2 AND data IS NOT NULL",
        )
        .bind(owner)
        .bind(id)
        .bind(time)
        .execute(&mut *db)
        .await
        .map_err(failure)?;
    }
    sqlx::query_scalar(
        "INSERT INTO habits(owner_id,id,data,updated_at) VALUES($1,$2,$3,$4)
         ON CONFLICT(owner_id,id) DO UPDATE SET seq=EXCLUDED.seq,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
         RETURNING seq")
        .bind(owner).bind(id).bind(data).bind(time).fetch_one(db).await.map_err(failure)
}

async fn completion_summary(
    db: &mut PgConnection,
    owner: Uuid,
    id: &str,
) -> DomainResult<HabitSummary> {
    let (total_completions, last_completion) = sqlx::query_as(
            "SELECT count(c.id), max(c.data->>'day')
             FROM habits h
             LEFT JOIN completions c ON c.owner_id=h.owner_id AND c.habit_id=h.id AND c.data IS NOT NULL
             WHERE h.owner_id=$1 AND h.id=$2 AND h.data IS NOT NULL
             GROUP BY h.id",
        )
        .bind(owner)
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(failure)?
        .ok_or_else(|| DomainError::not_found("Habit", id))?;
    Ok(HabitSummary {
        total_completions,
        last_completion,
        next_occurrence: None,
    })
}

#[async_trait]
impl RecordRepository for PostgresRecords {
    async fn get(&self, owner: Uuid, id: &str) -> DomainResult<Value> {
        sqlx::query_scalar(
            "SELECT data FROM habits WHERE owner_id=$1 AND id=$2 AND data IS NOT NULL",
        )
        .bind(owner)
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(failure)?
        .ok_or_else(|| DomainError::not_found("Habit", id))
    }

    async fn habit_summary(
        &self,
        owner: Uuid,
        id: &str,
        on: Option<CivilDay>,
    ) -> DomainResult<HabitSummary> {
        let Some(on) = on else {
            let mut connection = self.pool.acquire().await.map_err(failure)?;
            return completion_summary(&mut connection, owner, id).await;
        };

        // Choose the date from the same versions of the habit and events as the totals.
        let mut tx = self.pool.begin().await.map_err(failure)?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
        let mut summary = completion_summary(&mut tx, owner, id).await?;
        let habit: Value = sqlx::query_scalar(
            "SELECT data FROM habits WHERE owner_id=$1 AND id=$2 AND data IS NOT NULL",
        )
        .bind(owner)
        .bind(id)
        .fetch_one(&mut *tx)
        .await
        .map_err(failure)?;
        let tracker = |counts: Vec<(Date, u32)>| {
            Tracker::new(&habit, counts)
                .map_err(|error| DomainError::internal("database.records.habit.invalid", error))
        };
        if let Some((start, end)) = tracker(Vec::new())?.next_due_range(on.0) {
            let counts: Vec<(String, i64)> = sqlx::query_as(
                "SELECT data->>'day', count(*)
                 FROM completions
                 WHERE owner_id=$1 AND habit_id=$2 AND data IS NOT NULL
                     AND data->>'day' BETWEEN $3 AND $4
                 GROUP BY data->>'day'",
            )
            .bind(owner)
            .bind(id)
            .bind(start.to_string())
            .bind(end.to_string())
            .fetch_all(&mut *tx)
            .await
            .map_err(failure)?;
            let counts = counts
                .into_iter()
                .filter_map(|(day, count)| Some((day.parse().ok()?, u32::try_from(count).ok()?)))
                .collect();
            summary.next_occurrence = tracker(counts)?.next_due(on.0).map(|day| day.to_string());
        }
        tx.commit().await.map_err(failure)?;
        Ok(summary)
    }

    async fn list(
        &self,
        owner: Uuid,
        parent: Option<&str>,
        limit: u32,
        offset: u32,
    ) -> DomainResult<(Vec<Value>, u64)> {
        let (items, total): (Vec<Value>, i64) = if let Some(id) = parent {
            let items=sqlx::query_scalar(
                "SELECT data FROM completions WHERE owner_id=$1 AND habit_id=$2 AND data IS NOT NULL
                 ORDER BY data->>'day',id LIMIT $3 OFFSET $4")
                 .bind(owner).bind(id).bind(i64::from(limit)).bind(i64::from(offset));
            let count=sqlx::query_scalar(
                "SELECT (SELECT count(*) FROM completions WHERE owner_id=$1 AND habit_id=$2 AND data IS NOT NULL)
                 FROM habits WHERE owner_id=$1 AND id=$2 AND data IS NOT NULL").bind(owner).bind(id);
            let (rows, count) = tokio::try_join!(
                items.fetch_all(&self.pool),
                count.fetch_optional(&self.pool)
            )
            .map_err(failure)?;
            (
                rows,
                count.ok_or_else(|| DomainError::not_found("Habit", id))?,
            )
        } else {
            let items=sqlx::query_scalar(
                "SELECT data FROM habits WHERE owner_id=$1 AND data IS NOT NULL ORDER BY id LIMIT $2 OFFSET $3")
                .bind(owner).bind(i64::from(limit)).bind(i64::from(offset));
            let count = sqlx::query_scalar(
                "SELECT count(*) FROM habits WHERE owner_id=$1 AND data IS NOT NULL",
            )
            .bind(owner);
            tokio::try_join!(items.fetch_all(&self.pool), count.fetch_one(&self.pool))
                .map_err(failure)?
        };
        Ok((items, total as u64))
    }

    async fn write(
        &self,
        owner: Uuid,
        parent: Option<&str>,
        id: &str,
        data: Option<&Value>,
        create: bool,
    ) -> DomainResult<()> {
        let mut tx = self.begin(owner).await?;
        let event = parent.is_some();
        if let Some(habit) = parent
            && !live(&mut tx, owner, habit).await?
        {
            return Err(DomainError::not_found("Habit", habit));
        }
        let stored = current(&mut tx, owner, event, id).await?;
        if create {
            if let Some(row) = stored {
                if event && row.data.as_ref() == data {
                    return Ok(());
                }
                return Err(DomainError::business_rule(
                    "Record ID already used.",
                    "DUPLICATE_ID",
                ));
            }
            if room(&mut tx, owner).await? == 0 {
                return Err(DomainError::business_rule(LIMIT_MESSAGE, "RECORD_LIMIT"));
            }
        } else if !stored.is_some_and(|row| row.data.is_some() && row.habit_id.as_deref() == parent)
        {
            return Err(DomainError::not_found(
                if event { "Completion" } else { "Habit" },
                id,
            ));
        }
        let time: i64 =
            sqlx::query_scalar("SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint")
                .fetch_one(&mut *tx)
                .await
                .map_err(failure)?;
        persist(&mut tx, owner, event, id, data, time).await?;
        tx.commit().await.map_err(failure)
    }

    async fn sync(
        &self,
        owner: Uuid,
        cursor: i64,
        push: Vec<Push>,
        erase: bool,
    ) -> DomainResult<Value> {
        let mut tx = self.begin(owner).await?;
        let result = sync::exchange(&mut tx, owner, cursor, push, erase).await?;
        tx.commit().await.map_err(failure)?;
        Ok(result)
    }
}
