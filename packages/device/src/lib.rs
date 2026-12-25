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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    total_completions: usize,
    last_completion: Option<String>,
    next_occurrence: Option<String>,
}

impl Profile {
    pub fn read(
        &mut self,
        keys: &Keys,
        kind: &str,
        id: &str,
        envelope: &Envelope,
    ) -> Result<(), VaultError> {
        let data: Value = keys.open_value(RECORD_LABEL, kind, id, envelope)?;
        if data["id"] != id {
            return Err(VaultError::Damaged);
        }
        match kind {
            "habits" => {
                validation::habit(&data).map_err(|_| VaultError::Damaged)?;
                self.habits.insert(id.to_owned(), data);
            }
            "completions" => {
                validation::completion(&data).map_err(|_| VaultError::Damaged)?;
                let id = data["habitId"].as_str().ok_or(VaultError::Damaged)?;
                let day = data["day"]
                    .as_str()
                    .and_then(validation::parse_day)
                    .ok_or(VaultError::Damaged)?;
                self.completions.entry(id.to_owned()).or_default().push(day);
            }
            _ => return Err(VaultError::Damaged),
        }
        Ok(())
    }

    pub fn search(&self, query: &str) -> impl Iterator<Item = &Value> {
        self.habits.values().filter(move |habit| {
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
