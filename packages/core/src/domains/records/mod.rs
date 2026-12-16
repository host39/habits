//! Account-scoped habits and events. REST and device sync share the same validation.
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

    /// Only a stale base needs timestamp arbitration. Ties preserve the server record.
    pub fn wins(&self, seq: i64, updated_at: i64) -> bool {
        self.base == Some(seq) || self.updated_at > updated_at
    }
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
