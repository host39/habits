//! Sealed device sync. A partial page must never skip unseen records,
//! even when this request also accepted a higher sequence number.
use std::collections::HashMap;

use habits_core::DomainResult;
use habits_core::records::Push;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repositories::records::{LIMIT_MESSAGE, Stored, failure, room};

fn invalid(change: &Push, field: &str) -> Value {
    json!({"kind":change.kind,"id":change.id,"reason":"invalid","message":format!("Invalid field: {field}.")})
}

async fn batch(
    db: &mut PgConnection,
    owner: Uuid,
    changes: Vec<Push>,
    event: bool,
    rejected: &mut Vec<Value>,
) -> DomainResult<Vec<(String, i64)>> {
    if changes.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<_> = changes.iter().map(|change| change.id.as_str()).collect();
    let query = if event {
        "SELECT id,seq,updated_at,data FROM completions WHERE owner_id=$1 AND id=ANY($2)"
    } else {
        "SELECT id,seq,updated_at,data FROM habits WHERE owner_id=$1 AND id=ANY($2)"
    };
    let rows: Vec<Stored> = sqlx::query_as(query)
        .bind(owner)
        .bind(ids)
        .fetch_all(&mut *db)
        .await
        .map_err(failure)?;
    let stored: HashMap<_, _> = rows.into_iter().map(|row| (row.id.clone(), row)).collect();
    let mut available = room(db, owner).await?;
    let mut writes = Vec::new();
    for change in changes {
        if let Some(record) = stored.get(&change.id) {
            if !change.wins(record.seq) {
                rejected.push(json!({
                    "kind":change.kind,"id":change.id,"reason":"conflict",
                    "current":{"data":record.data,"seq":record.seq,"updatedAt":record.updated_at}
                }));
                continue;
            }
        } else {
            if !change.can_create() {
                rejected.push(invalid(&change, "base"));
                continue;
            }
            if available == 0 {
                rejected.push(json!({"kind":change.kind,"id":change.id,"reason":"invalid","message":LIMIT_MESSAGE}));
                continue;
            }
            available -= 1;
        }
        writes.push(json!({"id":change.id,"data":change.data,"updated_at":change.updated_at}));
    }
    if writes.is_empty() {
        return Ok(Vec::new());
    }
    let statement = if event {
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
) -> DomainResult<Value> {
    let mut accepted = Vec::new();
    let mut rejected = Vec::new();
    let mut exclude = Vec::new();
    let mut groups = [Vec::new(), Vec::new()];
    let mut order = HashMap::new();
    for (index, change) in push.into_iter().enumerate() {
        if let Err(field) = change.check() {
            rejected.push(invalid(&change, field));
            continue;
        }
        let key = (change.kind.clone(), change.id.clone());
        if order.contains_key(&key) {
            rejected.push(invalid(&change, "id"));
            continue;
        }
        order.insert(key, index);
        groups[usize::from(change.kind == "completions")].push(change);
    }
    for (kind, changes) in ["habits", "completions"].into_iter().zip(groups) {
        for (id, seq) in batch(db, owner, changes, kind == "completions", &mut rejected).await? {
            accepted.push((
                order[&(kind.to_string(), id.clone())],
                json!({"kind":kind,"id":id,"seq":seq}),
            ));
            exclude.push(seq);
        }
    }
    accepted.sort_unstable_by_key(|(index, _)| *index);
    let accepted: Vec<_> = accepted.into_iter().map(|(_, item)| item).collect();
    let mut pull: Vec<(i64, Value)> = sqlx::query_as(
        "SELECT seq,jsonb_build_object('seq',seq,'kind',kind,'id',id,'data',data,'updatedAt',updated_at)
         FROM (
             SELECT seq,'habits' AS kind,id,data,updated_at FROM habits WHERE owner_id=$1 AND seq>$2
             UNION ALL
             SELECT seq,'completions' AS kind,id,data,updated_at FROM completions WHERE owner_id=$1 AND seq>$2
         ) records WHERE seq<>ALL($3::bigint[]) ORDER BY seq LIMIT 1001")
        .bind(owner).bind(cursor).bind(&exclude).fetch_all(db).await.map_err(failure)?;
    let more = pull.len() > 1000;
    pull.truncate(1000);
    let mut next = pull.last().map_or(cursor, |(seq, _)| *seq);
    if !more && let Some(seq) = exclude.iter().max() {
        next = next.max(*seq);
    }
    let rows: Vec<_> = pull.into_iter().map(|(_, row)| row).collect();
    Ok(json!({"cursor":next,"accepted":accepted,"rejected":rejected,"pull":rows,"more":more}))
}
