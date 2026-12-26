use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// A habit and its schedule history. Completions are separate records.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Habit {
    pub id: String,
    #[schema(min_length = 1, max_length = 120)]
    pub name: String,
    pub group: Group,
    #[schema(min_items = 1, max_items = 3660)]
    pub schedules: Vec<Schedule>,
    pub archived: bool,
    #[serde(default, with = "optional", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(as = "_"))]
    #[schema(nullable = false, pattern = "^([01][0-9]|2[0-3]):[0-5][0-9]$")]
    pub reminder: Option<String>,
    #[serde(default, with = "optional", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(as = "_"))]
    #[schema(nullable = false, max_items = 32)]
    pub links: Option<Vec<Link>>,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum Group {
    Health,
    Mind,
    Home,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Schedule {
    #[schema(format = Date)]
    pub starts: String,
    pub cadence: Cadence,
    #[schema(max_items = 7)]
    pub days: Vec<u8>,
    #[schema(minimum = 1, maximum = 7)]
    pub target: u8,
    #[schema(minimum = 1, maximum = 20)]
    pub per_day: u8,
    #[serde(default, with = "optional", skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(as = "_"))]
    #[schema(nullable = false, minimum = 1, maximum = 365)]
    pub interval: Option<u16>,
    pub rule: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Cadence {
    Daily,
    Alternate,
    Days,
    Weekly,
    Custom,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Link {
    pub app: LinkApp,
    pub server: String,
    pub id: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum LinkApp {
    Taskies,
    Milestones,
    Habits,
}

#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Completion {
    pub id: String,
    pub habit_id: String,
    #[schema(format = Date)]
    pub day: String,
    #[schema(format = DateTime)]
    pub recorded_at: String,
}

/// A habit's entry in the Milestones picker.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HabitChoice {
    pub id: String,
    #[schema(min_length = 1, max_length = 120)]
    pub name: String,
    pub archived: bool,
}

/// A habit's live completion count, last completion, and requested next occurrence.
#[derive(Clone, Debug, Deserialize, Serialize, ToSchema)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HabitSummary {
    #[schema(minimum = 0)]
    pub total_completions: i64,
    #[schema(format = Date, required = true)]
    pub last_completion: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(test, ts(optional = nullable, as = "Option<String>"))]
    #[schema(value_type = Option<String>, format = Date)]
    pub next_occurrence: Option<Option<String>>,
}

fn present<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

// Omission is allowed. An explicit null must fail just as it does in a synced record.
mod optional {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn deserialize<'de, T: Deserialize<'de>, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<T>, D::Error> {
        T::deserialize(deserializer).map(Some)
    }

    pub fn serialize<T: Serialize, S: Serializer>(
        value: &Option<T>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        value.serialize(serializer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn omitted_fields_round_trip_but_nulls_and_embedded_events_fail() {
        let mut body = json!({
            "id":"h","name":"Walk","group":"Health","archived":false,
            "schedules":[{"starts":"2026-12-01","cadence":"daily","days":[],"perDay":1,"target":1,"rule":"FREQ=DAILY"}]
        });
        let habit: Habit = serde_json::from_value(body.clone()).expect("valid habit");
        assert_eq!(serde_json::to_value(habit).expect("habit"), body);
        body["reminder"] = json!(null);
        assert!(serde_json::from_value::<Habit>(body.clone()).is_err());
        body["reminder"] = json!("12:00");
        body["completions"] = json!([]);
        assert!(serde_json::from_value::<Habit>(body).is_err());
    }
}
