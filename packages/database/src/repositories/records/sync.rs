//! Taskies device protocol. A partial page must never skip unseen records,
//! even when this request also accepted a higher sequence number.
use std::collections::{HashMap, HashSet};

use habits_core::DomainResult;
use habits_core::records::Push;
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::repositories::records::{LIMIT_MESSAGE, Stored, failure, room};

fn invalid(change: &Push, field: &str) -> Value {
    json!({"kind":change.kind,"id":change.id,"reason":"invalid","message":format!("Invalid field: {field}.")})
}

struct Write {
    change: Push,
    new: bool,
    erase: bool,
    frees_slot: bool,
}

impl Write {
    fn json(self) -> Value {
        let Push {
            id,
            data,
            updated_at,
            ..
        } = self.change;
        json!({"id":id,"data":data,"updated_at":updated_at,"erase":self.erase})
    }
}

async fn limit(
    db: &mut PgConnection,
    owner: Uuid,
    writes: &mut Vec<Write>,
    rejected: &mut Vec<Value>,
) -> DomainResult<()> {
    let inserts = writes.iter().filter(|write| write.new).count();
    if inserts == 0 {
        return Ok(());
    }
    let mut available = room(db, owner).await?;
    let erased = writes.iter().filter(|write| write.frees_slot).count();
    if inserts <= available + erased {
        return Ok(());
    }
    // When the batch includes replacements, keep their original rows if the new
    // rows cannot all fit. Ordinary edits and tombstones still go through.
    writes.retain(|write| {
        if write.new && erased == 0 && available > 0 {
            available -= 1;
            return true;
        }
        if write.new || write.frees_slot {
            let Push { kind, id, .. } = &write.change;
            rejected.push(json!({"kind":kind,"id":id,"reason":"invalid","message":LIMIT_MESSAGE}));
            return false;
        }
        true
    });
    Ok(())
}

// Resolve parent records before checking event references, irrespective of
// the order in which a device queued changes. All reads share the writer lock.
async fn batch(
    db: &mut PgConnection,
    owner: Uuid,
    changes: Vec<Push>,
    event: bool,
    erase: bool,
    rejected: &mut Vec<Value>,
) -> DomainResult<Vec<(String, i64)>> {
    if changes.is_empty() {
        return Ok(Vec::new());
    }
    let keys: Vec<_> = changes.iter().map(|c| c.id.as_str()).collect();
    let query = if event {
        "SELECT id,seq,updated_at,data,habit_id FROM completions WHERE owner_id=$1 AND id=ANY($2)"
    } else {
        "SELECT id,seq,updated_at,data,NULL::text AS habit_id FROM habits WHERE owner_id=$1 AND id=ANY($2)"
    };
    let rows: Vec<Stored> = sqlx::query_as(query)
        .bind(owner)
        .bind(&keys)
        .fetch_all(&mut *db)
        .await
        .map_err(failure)?;
    let stored: HashMap<_, _> = rows.into_iter().map(|r| (r.id.clone(), r)).collect();
    let mut parents = HashSet::new();
    if event {
        let ids: Vec<_> = changes
            .iter()
            .filter_map(|c| c.data["habitId"].as_str())
            .collect();
        let live: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM habits WHERE owner_id=$1 AND id=ANY($2) AND data IS NOT NULL",
        )
        .bind(owner)
        .bind(&ids)
        .fetch_all(&mut *db)
        .await
        .map_err(failure)?;
        parents.extend(live);
    }

    let mut writes = Vec::new();
    for change in changes {
        let row = stored.get(&change.id);
        let erase = erase && change.erases();
        if row.is_none() && !erase && !change.can_create() {
            rejected.push(invalid(&change, "base"));
            continue;
        }
        if let Some(record) = row
            && !change.wins(
                record.seq,
                record.updated_at,
                record.data.as_ref().unwrap_or(&Value::Null),
            )
        {
            rejected.push(
                json!({"kind":change.kind,"id":change.id,"reason":"conflict",
                "current":{"data":record.data,"seq":record.seq,"updatedAt":record.updated_at}}),
            );
            continue;
        }
        let parent = change.data["habitId"].as_str();
        if event
            && parent.is_some_and(|id| {
                !parents.contains(id)
                    || row
                        .and_then(|r| r.habit_id.as_deref())
                        .is_some_and(|prior| prior != id)
            })
        {
            rejected.push(invalid(&change, "habitId"));
            continue;
        }
        writes.push(Write {
            change,
            new: !erase && row.is_none(),
            erase,
            frees_slot: erase && row.is_some(),
        });
    }
    limit(db, owner, &mut writes, rejected).await?;
    if writes.is_empty() {
        return Ok(Vec::new());
    }
    let writes = Value::Array(writes.into_iter().map(Write::json).collect());
    // A replay of an already erased identifier still gets an acknowledgement so
    // the device can drop its old cached record. It frees no storage a second time.
    let statement = if event {
        "WITH i AS (
             SELECT * FROM jsonb_to_recordset($2) AS i(id text,data jsonb,updated_at bigint,erase boolean)
         ), erased AS (
             DELETE FROM completions c USING i WHERE c.owner_id=$1 AND c.id=i.id AND i.erase
             RETURNING c.id
         ), written AS (
             INSERT INTO completions(owner_id,id,data,updated_at)
             SELECT $1,id,data,updated_at FROM i WHERE NOT erase
             ON CONFLICT(owner_id,id) DO UPDATE SET seq=EXCLUDED.seq,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
             RETURNING id,seq
         ) SELECT i.id,nextval('habit_changes') FROM i WHERE i.erase
           UNION ALL SELECT * FROM written"
    } else {
        sqlx::query(
            "UPDATE completions c SET data=NULL,seq=nextval('habit_changes'),updated_at=i.updated_at
             FROM jsonb_to_recordset($2) AS i(id text,data jsonb,updated_at bigint)
             WHERE c.owner_id=$1 AND c.habit_id=i.id AND i.data IS NULL AND c.data IS NOT NULL")
            .bind(owner).bind(&writes).execute(&mut *db).await.map_err(failure)?;
        "INSERT INTO habits(owner_id,id,data,updated_at)
         SELECT $1,id,data,updated_at FROM jsonb_to_recordset($2) AS i(id text,data jsonb,updated_at bigint)
         ON CONFLICT(owner_id,id) DO UPDATE SET seq=EXCLUDED.seq,updated_at=EXCLUDED.updated_at,data=EXCLUDED.data
         RETURNING id,seq"
    };
    sqlx::query_as(statement)
        .bind(owner)
        .bind(&writes)
        .fetch_all(db)
        .await
        .map_err(failure)
}

pub(crate) async fn exchange(
    db: &mut PgConnection,
    owner: Uuid,
    cursor: i64,
    push: Vec<Push>,
    erase: bool,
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
        for (id, seq) in batch(
            db,
            owner,
            changes,
            kind == "completions",
            erase,
            &mut rejected,
        )
        .await?
        {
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
