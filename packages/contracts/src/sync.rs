use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;
use utoipa::openapi::schema::{AnyOfBuilder, ObjectBuilder, Ref, Type};

use crate::{Completion, Habit};

/// Public deployment capability, independent of any account.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct TaskiesCapability {
    pub app: String,
    pub enabled: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncRequest {
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<i64>"))]
    #[schema(minimum = 0)]
    pub cursor: i64,
    #[serde(default)]
    #[cfg_attr(test, ts(optional, as = "Option<Vec<PushChange>>"))]
    #[schema(max_items = 500)]
    pub push: Vec<PushChange>,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum RecordKind {
    Habits,
    Completions,
}

/// A record of an encrypted account, sealed on the device in RSAuth's record format. `kid` names
/// the key. The record's kind and id are part of the seal.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SealedRecord {
    pub kid: String,
    pub sealed: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(untagged)]
pub enum RecordData {
    Habit(Habit),
    Completion(Completion),
    Sealed(SealedRecord),
    Deleted,
}

fn record_data() -> AnyOfBuilder {
    AnyOfBuilder::new()
        .item(Ref::from_schema_name(Habit::name()))
        .item(Ref::from_schema_name(Completion::name()))
        .item(Ref::from_schema_name(SealedRecord::name()))
        .item(ObjectBuilder::new().schema_type(Type::Null))
}

/// Send null data to delete. `updatedAt` is Unix milliseconds and `base` is the last seen sequence or null.
/// Invalid kinds and payloads are rejected individually by the sync service.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PushChange {
    #[schema(value_type = RecordKind)]
    #[cfg_attr(test, ts(as = "RecordKind"))]
    pub kind: String,
    pub id: String,
    #[schema(schema_with = record_data)]
    #[cfg_attr(test, ts(as = "RecordData"))]
    pub data: Value,
    pub updated_at: i64,
    #[cfg_attr(test, ts(optional = nullable))]
    pub base: Option<i64>,
}

/// Sync uses a single unwrapped envelope for both push and pull.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SyncResponse {
    pub cursor: i64,
    pub accepted: Vec<AcceptedChange>,
    pub rejected: Vec<RejectedChange>,
    #[schema(max_items = 1000)]
    pub pull: Vec<SyncRecord>,
    pub more: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AcceptedChange {
    pub kind: RecordKind,
    pub id: String,
    pub seq: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(tag = "reason", rename_all = "camelCase")]
pub enum RejectedChange {
    Invalid {
        kind: String,
        id: String,
        message: String,
    },
    Conflict {
        kind: RecordKind,
        id: String,
        current: RecordVersion,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RecordVersion {
    #[schema(schema_with = record_data)]
    pub data: RecordData,
    pub seq: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SyncRecord {
    pub kind: RecordKind,
    pub id: String,
    #[schema(schema_with = record_data)]
    pub data: RecordData,
    pub seq: i64,
    pub updated_at: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn first_pull_and_individual_rejections() {
        let first: SyncRequest = serde_json::from_value(json!({})).expect("first pull");
        assert_eq!(first.cursor, 0);
        assert!(first.push.is_empty());

        let batch: SyncRequest = serde_json::from_value(json!({"push":[
            {"kind":"habits","id":"h","updatedAt":1,"data":null,"base":7},
            {"kind":"invalid","id":"other","updatedAt":2,"data":false}
        ]}))
        .expect("the service checks each change");
        assert!(batch.push[0].data.is_null());
        assert_eq!(batch.push[0].base, Some(7));
        assert_eq!(batch.push[1].data, false);
    }

    #[test]
    fn omitted_data_cannot_delete_a_record() {
        assert!(
            serde_json::from_value::<PushChange>(json!({
                "kind":"habits","id":"h","updatedAt":1
            }))
            .is_err()
        );
    }

    #[test]
    fn sync_response_preserves_tombstones_and_rejection_details() {
        let body = json!({
            "cursor":10, "more":false,
            "accepted":[{"kind":"habits","id":"h","seq":10}],
            "rejected":[
                {"kind":"invalid","id":"other","reason":"invalid","message":"Invalid kind."},
                {"kind":"habits","id":"gone","reason":"conflict","current":{"seq":4,"data":null,"updatedAt":7}}
            ],
            "pull":[
                {"kind":"completions","id":"a","seq":8,"updatedAt":12,
                    "data":{"id":"a","habitId":"h","day":"2026-12-01","recordedAt":"2026-12-01T07:00:00Z"}},
                {"kind":"habits","id":"s","seq":9,"updatedAt":12,"data":{"kid":"k","sealed":"AbC"}}
            ]
        });
        let response: SyncResponse = serde_json::from_value(body.clone()).expect("response");
        assert_eq!(serde_json::to_value(response).expect("wire response"), body);
    }
}
