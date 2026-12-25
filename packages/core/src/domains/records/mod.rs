//! Account-scoped sync of sealed habits and completion events.
use std::sync::Arc;

use async_trait::async_trait;
use habits_domain::validation;
use serde_json::Value;
use uuid::Uuid;

use crate::{DomainError, DomainResult};

pub const MAX_SEQ: i64 = 9_007_199_254_740_991;
const MAX_TIME: i64 = 253_402_300_799_999;
/// A sealed record: the padded record with its key id, nonce and tag, in base64url.
const MAX_ENVELOPE: usize = 44 * 1024;
/// Completion ids that devices derive from the habit and the day, so replays share one record.
/// Anyone who knows the habit's id can find the day, so an encrypted account cannot use them.
const DERIVED_ID: &str = "occurrence-";

#[derive(Clone, Debug)]
pub struct Push {
    pub kind: String,
    pub id: String,
    pub data: Value,
    pub updated_at: i64,
    pub base: Option<i64>,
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
        match self.kind.as_str() {
            "habits" => {}
            "completions" if !self.id.starts_with(DERIVED_ID) => {}
            "completions" => return Err("id"),
            _ => return Err("kind"),
        }
        if self.data.is_null() {
            return Ok(());
        }
        check_envelope(&self.data)
    }

    pub fn can_create(&self) -> bool {
        self.base.is_none()
    }

    pub fn wins(&self, seq: i64) -> bool {
        self.base == Some(seq)
    }
}

fn check_envelope(data: &Value) -> Result<(), &'static str> {
    let shaped = data.as_object().is_some_and(|fields| fields.len() == 2)
        && data["kid"].as_str().is_some()
        && data["sealed"].as_str().is_some_and(|sealed| {
            (1..=MAX_ENVELOPE).contains(&sealed.len())
                && sealed
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        });
    if shaped { Ok(()) } else { Err("data") }
}

fn invalid(field: &str) -> DomainError {
    DomainError::validation("Invalid record field.").with_field(field)
}

/// Identifies the vault generation admitted by RSAuth for this exchange.
pub struct VaultVersion {
    pub kid: String,
    pub epoch: i64,
}

#[async_trait]
pub trait RecordRepository: Send + Sync {
    async fn sync(
        &self,
        owner: Uuid,
        cursor: i64,
        push: Vec<Push>,
        vault: VaultVersion,
    ) -> DomainResult<Value>;
}

#[async_trait]
pub trait Vaults: Send + Sync {
    async fn admit(&self, owner: Uuid, keys: &[Option<&str>]) -> DomainResult<VaultVersion>;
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

    pub async fn sync(&self, owner: Uuid, cursor: i64, push: Vec<Push>) -> DomainResult<Value> {
        check_exchange(cursor, &push)?;
        let keys: Vec<_> = push
            .iter()
            .filter(|change| !change.data.is_null())
            .map(|change| change.data["kid"].as_str())
            .collect();
        let vault = self.vaults.admit(owner, &keys).await?;
        self.store.sync(owner, cursor, push, vault).await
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
    fn updates_and_tombstones_require_the_current_revision() {
        let mut change = Push {
            kind: "habits".into(),
            id: "walk".into(),
            data: json!({"kid":"k","sealed":"AbC-_9"}),
            updated_at: 20,
            base: Some(1),
        };
        assert!(!change.can_create());
        assert!(change.wins(1));
        assert!(!change.wins(2));
        change.data = Value::Null;
        assert!(change.wins(1));
        assert!(!change.wins(2));
        change.base = None;
        assert!(change.can_create());
        assert!(!change.wins(1));
    }

    #[test]
    fn records_refuse_plaintext_extra_fields_and_derived_completion_ids() {
        let sealed = json!({"kid":"k","sealed":"AbC-_9"});
        let push = |kind: &str, id: &str, data: Value| Push {
            kind: kind.into(),
            id: id.into(),
            data,
            updated_at: 1,
            base: None,
        };
        assert_eq!(push("habits", "walk", sealed.clone()).check(), Ok(()));
        assert_eq!(
            push("completions", "event-a", sealed.clone()).check(),
            Ok(())
        );
        assert_eq!(
            push("completions", "occurrence-a", sealed).check(),
            Err("id")
        );
        assert_eq!(
            push("completions", "occurrence-a", Value::Null).check(),
            Err("id")
        );
        for data in [
            json!({"name":"Walk"}),
            json!({"kid":"k"}),
            json!({"kid":"k","sealed":""}),
            json!({"kid":"k","sealed":"a b"}),
            json!({"kid":"k","sealed":"a","name":"Walk"}),
            json!({"kid":"k","sealed":"a".repeat(MAX_ENVELOPE + 1)}),
        ] {
            assert_eq!(push("habits", "walk", data).check(), Err("data"));
        }
    }
}
