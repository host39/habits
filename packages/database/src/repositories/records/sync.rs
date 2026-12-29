//! Sealed device sync. A partial page must never skip unseen records,
//! even when this request also accepted a higher sequence number.
use std::collections::HashMap;

use habits_core::DomainResult;
use habits_core::records::{
    Accepted, Envelope, InvalidField, Kind, Push, Record, Rejection, SyncResult,
};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repositories::records::{failure, room};

#[derive(sqlx::FromRow)]
struct Stored {
    id: String,
    seq: i64,
    updated_at: i64,
    kid: Option<String>,
    sealed: Option<String>,
}

impl Stored {
    fn into_record(self, kind: Kind) -> Record {
        // Both columns are strings together or absent together by the table checks.
        let data = self
            .kid
            .zip(self.sealed)
            .map(|(kid, sealed)| Envelope { kid, sealed });
        Record {
            kind,
            id: self.id,
            seq: self.seq,
            updated_at: self.updated_at,
            data,
        }
    }
}

#[derive(sqlx::FromRow)]
struct Pulled {
    completion: bool,
    #[sqlx(flatten)]
    stored: Stored,
}

fn invalid(change: Push, field: InvalidField) -> Rejection {
    Rejection::Invalid {
        kind: change.kind,
        id: change.id,
        field,
    }
}

async fn batch(
    db: &mut PgConnection,
    owner: Uuid,
    changes: Vec<Push>,
    kind: Kind,
    rejected: &mut Vec<Rejection>,
) -> DomainResult<Vec<(String, i64)>> {
    if changes.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<_> = changes.iter().map(|change| change.id.as_str()).collect();
    let query = if kind == Kind::Completion {
        "SELECT id,seq,updated_at,data->>'kid' AS kid,data->>'sealed' AS sealed
         FROM completions WHERE owner_id=$1 AND id=ANY($2)"
    } else {
        "SELECT id,seq,updated_at,data->>'kid' AS kid,data->>'sealed' AS sealed
         FROM habits WHERE owner_id=$1 AND id=ANY($2)"
    };
    let rows: Vec<Stored> = sqlx::query_as(query)
        .bind(owner)
        .bind(ids)
        .fetch_all(&mut *db)
        .await
        .map_err(failure)?;
    let mut stored: HashMap<_, _> = rows.into_iter().map(|row| (row.id.clone(), row)).collect();
    let mut available = room(db, owner).await?;
    let mut writes = Vec::new();
    for change in changes {
        if let Some(record) = stored.remove(&change.id) {
            if !change.wins(record.seq) {
                rejected.push(Rejection::Conflict(record.into_record(kind)));
                continue;
            }
        } else {
            if !change.can_create() {
                rejected.push(invalid(change, InvalidField::Base));
                continue;
            }
            if available == 0 {
                rejected.push(Rejection::Limit {
                    kind: change.kind,
                    id: change.id,
                });
                continue;
            }
            available -= 1;
        }
        writes.push(json!({"id":change.id,"data":change.data,"updated_at":change.updated_at}));
    }
    if writes.is_empty() {
        return Ok(Vec::new());
    }
    let statement = if kind == Kind::Completion {
        "INSERT INTO completions(owner_id,id,data,updated_at)
         SELECT $1,id,data,updated_at FROM jsonb_to_recordset($2) AS i(id text,data jsonb,updated_at bigint)
         ON CONFLICT(owner_id,id) DO UPDATE SET seq=EXCLUDED.seq,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
         RETURNING id,seq"
    } else {
        "INSERT INTO habits(owner_id,id,data,updated_at)
         SELECT $1,id,data,updated_at FROM jsonb_to_recordset($2) AS i(id text,data jsonb,updated_at bigint)
         ON CONFLICT(owner_id,id) DO UPDATE SET seq=EXCLUDED.seq,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
         RETURNING id,seq"
    };
    sqlx::query_as(statement)
        .bind(owner)
        .bind(Value::Array(writes))
        .fetch_all(db)
        .await
        .map_err(failure)
}

pub(crate) async fn exchange(
    db: &mut PgConnection,
    owner: Uuid,
    cursor: i64,
    push: Vec<Push>,
) -> DomainResult<SyncResult> {
    let mut accepted = Vec::new();
    let mut rejected = Vec::new();
    let mut exclude = Vec::new();
    let mut groups = [Vec::new(), Vec::new()];
    let mut order = HashMap::new();
    for (index, change) in push.into_iter().enumerate() {
        let kind = match change.check() {
            Ok(kind) => kind,
            Err(field) => {
                rejected.push(invalid(change, field));
                continue;
            }
        };
        let key = (kind, change.id.clone());
        if order.contains_key(&key) {
            rejected.push(invalid(change, InvalidField::Id));
            continue;
        }
        order.insert(key, index);
        groups[usize::from(kind == Kind::Completion)].push(change);
    }
    for (kind, changes) in [Kind::Habit, Kind::Completion].into_iter().zip(groups) {
        for (id, seq) in batch(db, owner, changes, kind, &mut rejected).await? {
            accepted.push((order[&(kind, id.clone())], Accepted { kind, id, seq }));
            exclude.push(seq);
        }
    }
    accepted.sort_unstable_by_key(|(index, _)| *index);
    let accepted: Vec<_> = accepted.into_iter().map(|(_, item)| item).collect();
    let mut pull: Vec<Pulled> = sqlx::query_as(
        "SELECT seq,completion,id,updated_at,data->>'kid' AS kid,data->>'sealed' AS sealed
         FROM (
             SELECT seq,false AS completion,id,data,updated_at FROM habits WHERE owner_id=$1 AND seq>$2
             UNION ALL
             SELECT seq,true AS completion,id,data,updated_at FROM completions WHERE owner_id=$1 AND seq>$2
         ) records WHERE seq<>ALL($3::bigint[]) ORDER BY seq LIMIT 1001")
        .bind(owner).bind(cursor).bind(&exclude).fetch_all(db).await.map_err(failure)?;
    let more = pull.len() > 1000;
    pull.truncate(1000);
    let mut next = pull.last().map_or(cursor, |row| row.stored.seq);
    if !more && let Some(seq) = exclude.iter().max() {
        next = next.max(*seq);
    }
    let pull = pull
        .into_iter()
        .map(|row| {
            let kind = if row.completion {
                Kind::Completion
            } else {
                Kind::Habit
            };
            row.stored.into_record(kind)
        })
        .collect();
    Ok(SyncResult {
        cursor: next,
        accepted,
        rejected,
        pull,
        more,
    })
}
