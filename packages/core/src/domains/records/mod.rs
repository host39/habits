//! Account-scoped habits and events. REST and device sync share the same validation.
use std::str::FromStr;
use std::sync::Arc;

use async_trait::async_trait;
use habits_domain::{Date, validation};
use serde_json::Value;
use uuid::Uuid;

use crate::{DomainError, DomainResult};

pub const MAX_SEQ: i64 = 9_007_199_254_740_991;
const MAX_TIME: i64 = 253_402_300_799_999;
const MAX_RECORD: usize = 32 * 1024;
/// A sealed record: the padded record with its key id, nonce and tag, in base64url.
const MAX_ENVELOPE: usize = 44 * 1024;
/// Completion ids that devices derive from the habit and the day, so replays share one record.
/// Anyone who knows the habit's id can find the day, so an encrypted account cannot use them.
const DERIVED_ID: &str = "occurrence-";

#[derive(Clone, Copy)]
pub struct CivilDay(pub Date);

impl FromStr for CivilDay {
    type Err = DomainError;

    fn from_str(value: &str) -> DomainResult<Self> {
        validation::parse_day(value).map(Self).ok_or_else(|| {
            DomainError::validation("Use a civil date in YYYY-MM-DD format.").with_field("on")
        })
    }
}

#[derive(Clone, Debug)]
pub struct Push {
    pub kind: String,
    pub id: String,
    pub data: Value,
    pub updated_at: i64,
    pub base: Option<i64>,
    pub taskies: bool,
}

impl Push {
    pub fn check(&self) -> Result<(), &'static str> {
        if !(0..=MAX_TIME).contains(&self.updated_at) {
            return Err("updatedAt");
        }
        if self.base.is_some_and(|s| !(0..=MAX_SEQ).contains(&s)) {
            return Err("base");
        }
        if !validation::valid_id(&self.id) {
            return Err("id");
        }
        let event = match self.kind.as_str() {
            "habits" => false,
            "completions" => true,
            _ => return Err("kind"),
        };
        if self.data.is_null() {
            return Ok(());
        }
        if key_id(&self.data).is_some() {
            return check_envelope(&self.data, self.derived());
        }
        if self.data["id"] != self.id {
            return Err("data.id");
        }
        check_data(&self.data, event)
    }

    fn derived(&self) -> bool {
        self.kind == "completions" && self.id.starts_with(DERIVED_ID)
    }

    /// Encryption replaces a derived id, whose tombstone would still tell the day.
    pub fn erases(&self) -> bool {
        self.data.is_null() && self.derived()
    }

    /// A delayed edit cannot undo a link change or replay a scheduled slot over an undo. The
    /// server cannot see either in an encrypted record, so it always needs the latest revision.
    fn conditional(&self, current: &Value) -> bool {
        self.taskies
            || self.derived()
            || key_id(&self.data).is_some()
            || key_id(current).is_some()
            || links(&self.data) != links(current)
    }

    pub fn can_create(&self) -> bool {
        self.base.is_none() || !self.conditional(&Value::Null)
    }

    pub fn wins(&self, seq: i64, updated_at: i64, current: &Value) -> bool {
        self.base == Some(seq) || (self.updated_at > updated_at && !self.conditional(current))
    }
}

fn links(data: &Value) -> &[Value] {
    data["links"].as_array().map_or(&[], Vec::as_slice)
}

/// The key an encrypted record is sealed with, or none for plaintext.
fn key_id(data: &Value) -> Option<&str> {
    data["kid"].as_str()
}

fn check_envelope(data: &Value, derived: bool) -> Result<(), &'static str> {
    if derived {
        return Err("id");
    }
    let shaped = data.as_object().is_some_and(|fields| fields.len() == 2)
        && data["sealed"].as_str().is_some_and(|sealed| {
            (1..=MAX_ENVELOPE).contains(&sealed.len())
                && sealed
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        });
    if shaped { Ok(()) } else { Err("data") }
}

fn check_data(data: &Value, event: bool) -> Result<(), &'static str> {
    if data.to_string().len() > MAX_RECORD {
        return Err("data");
    }
    if event {
        validation::completion(data)
    } else {
        validation::habit(data)
    }
}
fn validate_id(id: &str) -> DomainResult<()> {
    if validation::valid_id(id) {
        Ok(())
    } else {
        Err(invalid("id"))
    }
}
fn invalid(field: &str) -> DomainError {
    DomainError::validation("Invalid record field.").with_field(field)
}

/// Live completion summary and the requested next occurrence.
pub struct HabitSummary {
    pub total_completions: i64,
    pub last_completion: Option<String>,
    pub next_occurrence: Option<String>,
}

#[async_trait]
pub trait RecordRepository: Send + Sync {
    async fn list(
        &self,
        owner: Uuid,
        parent: Option<&str>,
        limit: u32,
        offset: u32,
    ) -> DomainResult<(Vec<Value>, u64)>;
    async fn get(&self, owner: Uuid, id: &str) -> DomainResult<Value>;
    async fn habit_summary(
        &self,
        owner: Uuid,
        id: &str,
        on: Option<CivilDay>,
    ) -> DomainResult<HabitSummary>;
    async fn write(
        &self,
        owner: Uuid,
        parent: Option<&str>,
        id: &str,
        data: Option<&Value>,
        create: bool,
    ) -> DomainResult<()>;
    /// With `erase`, deleting a record whose id tells the day leaves no tombstone.
    async fn sync(
        &self,
        owner: Uuid,
        cursor: i64,
        push: Vec<Push>,
        erase: bool,
    ) -> DomainResult<Value>;
}

/// Whether an account is encrypted, and with which key.
#[async_trait]
pub trait Vaults: Send + Sync {
    /// Checks the key id of every record a client sends, none for plaintext, and returns whether
    /// the account is encrypted. A refusal is a [`DomainError::Conflict`].
    async fn admit(&self, owner: Uuid, keys: &[Option<&str>]) -> DomainResult<bool>;
}

fn encrypted(message: &str) -> DomainError {
    DomainError::conflict(message, "ENCRYPTION_REQUIRED")
}

#[derive(Clone)]
pub struct Records {
    store: Arc<dyn RecordRepository>,
    vaults: Arc<dyn Vaults>,
}
impl Records {
    pub fn new(store: Arc<dyn RecordRepository>, vaults: Arc<dyn Vaults>) -> Self {
        Self { store, vaults }
    }

    /// Everything but sync reads or writes plaintext, which an encrypted account does not have.
    async fn plaintext(&self, owner: Uuid) -> DomainResult<()> {
        self.vaults.admit(owner, &[None]).await.map(|_| ())
    }
    pub async fn list(
        &self,
        owner: Uuid,
        parent: Option<&str>,
        limit: u32,
        offset: u32,
    ) -> DomainResult<(Vec<Value>, u64)> {
        if let Some(id) = parent {
            validate_id(id)?;
        }
        if !(1..=100).contains(&limit) {
            return Err(invalid("limit"));
        }
        self.plaintext(owner).await?;
        self.store.list(owner, parent, limit, offset).await
    }
    pub async fn get(&self, owner: Uuid, id: &str) -> DomainResult<Value> {
        validate_id(id)?;
        self.plaintext(owner).await?;
        self.store.get(owner, id).await
    }
    pub async fn habit_summary(
        &self,
        owner: Uuid,
        id: &str,
        on: Option<CivilDay>,
    ) -> DomainResult<HabitSummary> {
        validate_id(id)?;
        self.plaintext(owner).await?;
        self.store.habit_summary(owner, id, on).await
    }

    pub async fn create(
        &self,
        owner: Uuid,
        parent: Option<&str>,
        data: Value,
    ) -> DomainResult<Value> {
        check_data(&data, parent.is_some()).map_err(invalid)?;
        if parent.is_some_and(|id| data["habitId"] != id) {
            return Err(invalid("habitId"));
        }
        let id = data["id"].as_str().ok_or_else(|| invalid("id"))?;
        self.plaintext(owner).await?;
        self.store
            .write(owner, parent, id, Some(&data), true)
            .await?;
        Ok(data)
    }
    pub async fn update(&self, owner: Uuid, id: &str, data: Value) -> DomainResult<Value> {
        check_data(&data, false).map_err(invalid)?;
        if data["id"] != id {
            return Err(invalid("id"));
        }
        self.plaintext(owner).await?;
        self.store
            .write(owner, None, id, Some(&data), false)
            .await?;
        Ok(data)
    }
    pub async fn delete(&self, owner: Uuid, parent: Option<&str>, id: &str) -> DomainResult<()> {
        validate_id(id)?;
        if let Some(habit) = parent {
            validate_id(habit)?;
        }
        self.plaintext(owner).await?;
        self.store.write(owner, parent, id, None, false).await
    }
    pub async fn sync(&self, owner: Uuid, cursor: i64, push: Vec<Push>) -> DomainResult<Value> {
        check_exchange(cursor, &push)?;
        let keys: Vec<_> = push
            .iter()
            .filter(|change| !change.data.is_null())
            .map(|change| key_id(&change.data))
            .collect();
        let sealed = self.vaults.admit(owner, &keys).await?;
        self.store.sync(owner, cursor, push, sealed).await
    }

    /// Taskies devices read and write plaintext.
    pub async fn sync_taskies(
        &self,
        owner: Uuid,
        cursor: i64,
        push: Vec<Push>,
    ) -> DomainResult<Value> {
        check_exchange(cursor, &push)?;
        if self.vaults.admit(owner, &[]).await? {
            return Err(encrypted(
                "Taskies cannot link to an encrypted Habits account.",
            ));
        }
        self.store.sync(owner, cursor, push, false).await
    }

    /// Writes the records of an encrypted account back in plaintext, the step before its owner
    /// turns encryption off. Only this accepts plaintext while the account has a key.
    pub async fn decrypt(&self, owner: Uuid, cursor: i64, push: Vec<Push>) -> DomainResult<Value> {
        check_exchange(cursor, &push)?;
        if push
            .iter()
            .any(|change| change.data.is_null() || key_id(&change.data).is_some())
        {
            return Err(invalid("push"));
        }
        if !self.vaults.admit(owner, &[]).await? {
            return Err(DomainError::conflict(
                "Encryption is off for this account.",
                "ENCRYPTION_OFF",
            ));
        }
        self.store.sync(owner, cursor, push, false).await
    }
}

fn check_exchange(cursor: i64, push: &[Push]) -> DomainResult<()> {
    if !(0..=MAX_SEQ).contains(&cursor) {
        return Err(invalid("cursor"));
    }
    if push.len() > 500 {
        return Err(invalid("push"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_ordinary_edits_use_timestamps() {
        let linked =
            json!({"links":[{"app":"taskies","server":"https://tasks.example.org","id":"t"}]});
        let mut change = Push {
            kind: "habits".into(),
            id: "walk".into(),
            data: linked.clone(),
            updated_at: 20,
            base: Some(1),
            taskies: false,
        };
        assert!(change.wins(2, 10, &linked));
        assert!(!change.wins(2, 20, &linked));
        assert!(!change.wins(2, 10, &json!({})));
        change.data = Value::Null;
        assert!(!change.wins(2, 10, &linked));
        assert!(change.wins(2, 10, &json!({"links":[]})));
        change.taskies = true;
        assert!(!change.can_create());
        assert!(!change.wins(2, 10, &Value::Null));
        assert!(change.wins(1, 30, &Value::Null));

        change.taskies = false;
        change.kind = "completions".into();
        assert!(change.wins(2, 10, &Value::Null));
        change.id = "occurrence-slot".into();
        assert!(!change.can_create());
        assert!(!change.wins(2, 10, &Value::Null));
        change.base = None;
        assert!(change.can_create());
        assert!(!change.wins(2, 10, &Value::Null));
    }
    #[test]
    fn an_envelope_has_no_other_fields_and_no_derived_id() {
        let sealed = json!({"kid":"k","sealed":"AbC-_9"});
        let push = |kind: &str, id: &str, data: Value| Push {
            kind: kind.into(),
            id: id.into(),
            data,
            updated_at: 1,
            base: None,
            taskies: false,
        };
        assert_eq!(push("habits", "walk", sealed.clone()).check(), Ok(()));
        assert_eq!(
            push("completions", "slot-a", sealed.clone()).check(),
            Ok(())
        );
        assert_eq!(
            push("completions", "occurrence-a", sealed.clone()).check(),
            Err("id")
        );
        for data in [
            json!({"kid":"k"}),
            json!({"kid":"k","sealed":""}),
            json!({"kid":"k","sealed":"a b"}),
            json!({"kid":"k","sealed":"a","name":"Walk"}),
            json!({"kid":"k","sealed":"a".repeat(MAX_ENVELOPE + 1)}),
        ] {
            assert_eq!(push("habits", "walk", data).check(), Err("data"));
        }
        let late = Push {
            updated_at: 20,
            ..push("habits", "walk", sealed.clone())
        };
        assert!(!late.wins(2, 10, &sealed));
        assert!(!late.wins(2, 10, &json!({})));
        let plain = Push {
            data: json!({}),
            ..late
        };
        assert!(!plain.wins(2, 10, &sealed));
        assert!(plain.wins(2, 10, &json!({})));
    }

    #[test]
    fn civil_days_are_strict() {
        assert!("2026-12-19".parse::<CivilDay>().is_ok());
        for value in [
            "2026-2-01",
            "2026-02-29",
            "1899-12-31",
            "2026-12-19T13:00:00Z",
        ] {
            assert!(value.parse::<CivilDay>().is_err(), "{value}");
        }
    }
}
