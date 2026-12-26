//! Shared habit queries on validated, opened records. No transport or storage.
use std::collections::BTreeMap;

pub use habits_domain::{Date, InvalidHabit, Period, Tracker, validation};
use rsauth::vault::{Envelope, Keys, VaultError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const RECORD_LABEL: &str = "habits/record/v1";

pub fn matches_name(name: &str, archived: bool, query: &str) -> bool {
    let query = query.trim();
    if query.is_empty() {
        return !archived;
    }
    name.to_lowercase().contains(&query.to_lowercase())
}

#[derive(Default)]
pub struct Profile {
    habits: BTreeMap<String, Value>,
    completions: BTreeMap<String, Vec<Date>>,
}

enum Record {
    Habit(Value),
    Completion { habit_id: String, day: Date },
}

impl Record {
    fn open(keys: &Keys, kind: &str, id: &str, envelope: &Envelope) -> Result<Self, VaultError> {
        let data: Value = keys.open_value(RECORD_LABEL, kind, id, envelope)?;
        if data["id"] != id {
            return Err(VaultError::Damaged);
        }
        match kind {
            "habits" => {
                validation::habit(&data).map_err(|_| VaultError::Damaged)?;
                Ok(Self::Habit(data))
            }
            "completions" => {
                validation::completion(&data).map_err(|_| VaultError::Damaged)?;
                let habit_id = data["habitId"]
                    .as_str()
                    .ok_or(VaultError::Damaged)?
                    .to_owned();
                let day = data["day"]
                    .as_str()
                    .and_then(validation::parse_day)
                    .ok_or(VaultError::Damaged)?;
                Ok(Self::Completion { habit_id, day })
            }
            _ => Err(VaultError::Damaged),
        }
    }
}

/// Accumulates revisions from ordered sync pages. A record can change between pages.
#[derive(Default)]
pub struct ProfileSync {
    records: BTreeMap<(String, String), Record>,
}

impl ProfileSync {
    pub fn apply(
        &mut self,
        kind: String,
        id: String,
        data: Option<(&Keys, &Envelope)>,
    ) -> Result<(), VaultError> {
        if !matches!(kind.as_str(), "habits" | "completions") || !validation::valid_id(&id) {
            return Err(VaultError::Damaged);
        }
        if let Some((keys, envelope)) = data {
            let record = Record::open(keys, &kind, &id, envelope)?;
            self.records.insert((kind, id), record);
        } else {
            self.records.remove(&(kind, id));
        }
        Ok(())
    }

    pub fn finish(self) -> Profile {
        let mut profile = Profile::default();
        for ((_, id), record) in self.records {
            profile.insert(id, record);
        }
        profile
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub total_completions: usize,
    pub last_completion: Option<String>,
    pub next_occurrence: Option<String>,
}

impl Profile {
    pub fn read(
        &mut self,
        keys: &Keys,
        kind: &str,
        id: &str,
        envelope: &Envelope,
    ) -> Result<(), VaultError> {
        self.insert(id, Record::open(keys, kind, id, envelope)?);
        Ok(())
    }

    fn insert(&mut self, id: impl Into<String>, record: Record) {
        match record {
            Record::Habit(data) => {
                self.habits.insert(id.into(), data);
            }
            Record::Completion { habit_id, day } => {
                self.completions.entry(habit_id).or_default().push(day);
            }
        }
    }

    pub fn habits(&self) -> impl ExactSizeIterator<Item = &Value> {
        self.habits.values()
    }

    pub fn search(&self, query: &str) -> impl Iterator<Item = &Value> {
        self.habits().filter(move |habit| {
            let name = habit["name"].as_str().unwrap_or_default();
            let archived = habit["archived"].as_bool().unwrap_or(false);
            matches_name(name, archived, query)
        })
    }

    pub fn summary(&self, id: &str, day: Date) -> Result<Option<Summary>, InvalidHabit> {
        let Some(habit) = self.habits.get(id) else {
            return Ok(None);
        };
        let days = self.completions.get(id).map_or(&[][..], Vec::as_slice);
        let tracker = Tracker::new(habit, days.iter().map(|day| (*day, 1)))?;
        Ok(Some(Summary {
            total_completions: days.len(),
            last_completion: days.iter().max().map(ToString::to_string),
            next_occurrence: tracker.next_due(day).map(|day| day.to_string()),
        }))
    }
}

pub const TOOLS: &str = include_str!("tools.json");

#[derive(Deserialize)]
#[serde(
    tag = "name",
    content = "arguments",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum Call {
    SearchHabits { query: String },
    HabitSummary { id: String, day: String },
}

impl Call {
    pub fn run(self, profile: &Profile) -> Result<Value, &'static str> {
        match self {
            Self::SearchHabits { query } if query.chars().count() <= 120 => {
                Ok(json!(
                profile.search(&query).take(100).map(|habit| {
                    json!({"id":habit["id"],"name":habit["name"],"archived":habit["archived"]})
                }).collect::<Vec<_>>()
            ))
            }
            Self::HabitSummary { id, day } if validation::valid_id(&id) => {
                let day = validation::parse_day(&day).ok_or("Use a date in YYYY-MM-DD format.")?;
                let summary = profile
                    .summary(&id, day)
                    .map_err(|_| "The habit could not be read.")?
                    .ok_or("Habit not found.")?;
                Ok(json!(summary))
            }
            _ => Err("Invalid tool arguments."),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sync_uses_the_latest_live_revision_of_each_record() {
        let mut fixture_byte = 0;
        let mut fixture_random = |bytes: &mut [u8]| {
            fixture_byte += 1;
            bytes.fill(fixture_byte);
        };
        let keys = Keys::generate(&mut fixture_random);
        let mut records = ProfileSync::default();
        let mut read = |kind: &str, id: &str, data: Value| {
            let envelope = keys
                .seal_value(&mut fixture_random, RECORD_LABEL, kind, id, &data)
                .expect("sealed fixture");
            records
                .apply(kind.to_owned(), id.to_owned(), Some((&keys, &envelope)))
                .expect("valid record");
        };
        for id in ["walk", "deleted"] {
            read(
                "habits",
                id,
                json!({
                    "id": id, "name": id, "group": "Health", "archived": false,
                    "schedules": [{
                        "starts": "2024-02-28", "cadence": "daily", "days": [],
                        "target": 1, "perDay": 2, "rule": "FREQ=DAILY"
                    }]
                }),
            );
        }
        for (id, day) in [
            ("corrected", "2024-02-28"),
            ("undone", "2024-03-01"),
            ("corrected", "2024-02-29"),
        ] {
            read(
                "completions",
                id,
                json!({
                    "id": id, "habitId": "walk", "day": day,
                    "recordedAt": "2024-03-01T02:15:00Z"
                }),
            );
        }
        records
            .apply("completions".to_owned(), "undone".to_owned(), None)
            .expect("completion tombstone");
        records
            .apply("habits".to_owned(), "deleted".to_owned(), None)
            .expect("habit tombstone");
        let profile = records.finish();
        let day = validation::parse_day("2024-02-28").expect("fixture day");
        let summary = profile
            .summary("walk", day)
            .expect("valid habit")
            .expect("walk exists");
        assert_eq!(summary.total_completions, 1);
        assert_eq!(summary.last_completion.as_deref(), Some("2024-02-29"));
        assert!(
            profile
                .summary("deleted", day)
                .expect("valid query")
                .is_none()
        );
    }
}
