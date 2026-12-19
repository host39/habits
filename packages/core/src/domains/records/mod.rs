//! Account-scoped habits and events. REST and device sync share the same validation.
mod due;

pub use due::{CivilDay, DueWindow};
use std::sync::Arc;

use async_trait::async_trait;
use serde_json::Value;
use uuid::Uuid;

use crate::{DomainError, DomainResult, validation};

pub const MAX_SEQ: i64 = 9_007_199_254_740_991;
const MAX_TIME: i64 = 253_402_300_799_999;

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
        if self.data["id"] != self.id {
            return Err("data.id");
        }
        check_data(&self.data, event)
    }

    /// A delayed edit cannot undo a link change or replay a scheduled slot over an undo.
    fn conditional(&self, current: &Value) -> bool {
        self.taskies
            || (self.kind == "completions" && self.id.starts_with("occurrence-"))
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

fn check_data(data: &Value, event: bool) -> Result<(), &'static str> {
    if data.to_string().len() > 32 * 1024 {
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
    async fn sync(&self, owner: Uuid, cursor: i64, push: Vec<Push>) -> DomainResult<Value>;
}

#[derive(Clone)]
pub struct Records(Arc<dyn RecordRepository>);
impl Records {
    pub fn new(store: Arc<dyn RecordRepository>) -> Self {
        Self(store)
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
        self.0.list(owner, parent, limit, offset).await
    }
    pub async fn get(&self, owner: Uuid, id: &str) -> DomainResult<Value> {
        validate_id(id)?;
        self.0.get(owner, id).await
    }
    pub async fn habit_summary(
        &self,
        owner: Uuid,
        id: &str,
        on: Option<CivilDay>,
    ) -> DomainResult<HabitSummary> {
        validate_id(id)?;
        self.0.habit_summary(owner, id, on).await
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
        self.0.write(owner, parent, id, Some(&data), true).await?;
        Ok(data)
    }
    pub async fn update(&self, owner: Uuid, id: &str, data: Value) -> DomainResult<Value> {
        check_data(&data, false).map_err(invalid)?;
        if data["id"] != id {
            return Err(invalid("id"));
        }
        self.0.write(owner, None, id, Some(&data), false).await?;
        Ok(data)
    }
    pub async fn delete(&self, owner: Uuid, parent: Option<&str>, id: &str) -> DomainResult<()> {
        validate_id(id)?;
        if let Some(habit) = parent {
            validate_id(habit)?;
        }
        self.0.write(owner, parent, id, None, false).await
    }
    pub async fn sync(&self, owner: Uuid, cursor: i64, push: Vec<Push>) -> DomainResult<Value> {
        if !(0..=MAX_SEQ).contains(&cursor) {
            return Err(invalid("cursor"));
        }
        if push.len() > 500 {
            return Err(invalid("push"));
        }
        self.0.sync(owner, cursor, push).await
    }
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
}
