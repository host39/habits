//! Next-due policy for the Habits summary, following the offline web model.

use std::collections::BTreeMap;
use std::str::FromStr;

use chrono::{Datelike, Days, NaiveDate};
use serde_json::Value;

use crate::{DomainError, DomainResult, validation::parse_day};

#[derive(Clone, Copy)]
pub struct CivilDay(NaiveDate);

impl FromStr for CivilDay {
    type Err = DomainError;

    fn from_str(value: &str) -> DomainResult<Self> {
        parse_day(value).map(Self).ok_or_else(|| {
            DomainError::validation("Use a civil date in YYYY-MM-DD format.").with_field("on")
        })
    }
}

enum Cadence {
    Interval(i64),
    Days(Vec<u32>),
    Weekly(i64),
}

struct Schedule {
    starts: NaiveDate,
    cadence: Cadence,
    per_day: i64,
}

fn invalid_schedule() -> DomainError {
    DomainError::internal(
        "habits.occurrence.schedule.invalid",
        "Invalid saved habit schedule.",
    )
}

impl Schedule {
    fn read(value: &Value) -> DomainResult<Self> {
        let starts = value["starts"]
            .as_str()
            .and_then(parse_day)
            .ok_or_else(invalid_schedule)?;
        let per_day = value["perDay"].as_i64().ok_or_else(invalid_schedule)?;
        let cadence = match value["cadence"].as_str() {
            Some("daily") => Cadence::Interval(1),
            Some("alternate") => Cadence::Interval(2),
            Some("custom") => Cadence::Interval(
                value["interval"]
                    .as_i64()
                    .filter(|value| (1..=365).contains(value))
                    .ok_or_else(invalid_schedule)?,
            ),
            Some("days") => Cadence::Days(
                value["days"]
                    .as_array()
                    .ok_or_else(invalid_schedule)?
                    .iter()
                    .map(|day| {
                        day.as_u64()
                            .filter(|day| *day < 7)
                            .map(|day| day as u32)
                            .ok_or_else(invalid_schedule)
                    })
                    .collect::<DomainResult<_>>()?,
            ),
            Some("weekly") => {
                Cadence::Weekly(value["target"].as_i64().ok_or_else(invalid_schedule)?)
            }
            _ => return Err(invalid_schedule()),
        };
        Ok(Self {
            starts,
            cadence,
            per_day,
        })
    }
}

/// Schedule revisions and bounded date range used to resolve one occurrence.
pub struct DueWindow {
    start: NaiveDate,
    schedules: Vec<Schedule>,
}

const SEARCH_DAYS: u64 = 365;

fn monday(day: NaiveDate) -> NaiveDate {
    day - Days::new(u64::from(day.weekday().num_days_from_monday()))
}

impl DueWindow {
    pub fn from_habit(habit: &Value, on: CivilDay) -> DomainResult<Option<Self>> {
        if habit["archived"].as_bool().ok_or_else(invalid_schedule)? {
            return Ok(None);
        }
        let schedules = habit["schedules"]
            .as_array()
            .ok_or_else(invalid_schedule)?
            .iter()
            .map(Schedule::read)
            .collect::<DomainResult<Vec<_>>>()?;
        let Some(first) = schedules.first() else {
            return Ok(None);
        };
        Ok(Some(Self {
            start: on.0.max(first.starts),
            schedules,
        }))
    }

    /// The first candidate can depend on as many as six earlier days in its ISO week.
    pub fn day_range(&self) -> (String, String) {
        (
            monday(self.start).to_string(),
            (self.start + Days::new(SEARCH_DAYS)).to_string(),
        )
    }

    fn schedule_at(&self, day: NaiveDate) -> Option<&Schedule> {
        self.schedules
            .partition_point(|entry| entry.starts <= day)
            .checked_sub(1)
            .map(|index| &self.schedules[index])
    }

    fn weekly_due(&self, day: NaiveDate, target: i64, count: &impl Fn(NaiveDate) -> i64) -> bool {
        let week = monday(day);
        let mut start = day;
        while start > week {
            let previous = start - Days::new(1);
            if !matches!(
                self.schedule_at(previous).map(|schedule| &schedule.cadence),
                Some(Cadence::Weekly(_))
            ) {
                break;
            }
            start = previous;
        }
        let mut credits = 0;
        for offset in 0..(day - start).num_days() as u64 {
            let date = start + Days::new(offset);
            if let Some(Schedule {
                cadence: Cadence::Weekly(quota),
                per_day,
                ..
            }) = self.schedule_at(date)
                && credits < *quota
                && count(date) >= *per_day
            {
                credits += 1;
            }
        }
        credits < target
    }

    pub fn next(&self, counts: &[(String, i64)]) -> Option<String> {
        let counts: BTreeMap<_, _> = counts
            .iter()
            .map(|(day, count)| (day.as_str(), *count))
            .collect();
        let count = |day: NaiveDate| counts.get(day.to_string().as_str()).copied().unwrap_or(0);
        (0..=SEARCH_DAYS)
            .map(|offset| self.start + Days::new(offset))
            .find(|&day| {
                let Some(schedule) = self.schedule_at(day) else {
                    return false;
                };
                if count(day) >= schedule.per_day {
                    return false;
                }
                match &schedule.cadence {
                    Cadence::Interval(interval) => {
                        (day - schedule.starts).num_days() % interval == 0
                    }
                    Cadence::Days(days) => days.contains(&day.weekday().num_days_from_sunday()),
                    Cadence::Weekly(target) => self.weekly_due(day, *target, &count),
                }
            })
            .map(|day| day.to_string())
    }
}

#[cfg(test)]
mod tests;
