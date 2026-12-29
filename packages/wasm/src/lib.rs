//! WebAssembly bindings to `habits-device` for `@habits/wasm`, whose `ts/index.ts` is the typed
//! entry point. Days cross as `YYYY-MM-DD` text and totals as number arrays.

use habits_device::{Date, InvalidHabit, Period, validation};
use serde_json::Value;
use wasm_bindgen::JsError;
use wasm_bindgen::prelude::wasm_bindgen;

fn date(day: &str) -> Result<Date, JsError> {
    Ok(day.parse()?)
}

/// `[completions, expected, complete, success]`, with -1 for no success rate.
fn totals(period: Period) -> Vec<i32> {
    [
        Some(period.completions),
        Some(period.expected),
        Some(period.complete),
        period.success(),
    ]
    .map(|value| value.map_or(-1, |value| i32::try_from(value).unwrap_or(i32::MAX)))
    .to_vec()
}

/// Check a complete habit record using the same rules as sync.
#[wasm_bindgen(js_name = validHabit)]
pub fn valid_habit(record: &str) -> bool {
    serde_json::from_str(record).is_ok_and(|data| validation::habit(&data).is_ok())
}

/// Check a completion, including the ID of its parent habit.
#[wasm_bindgen(js_name = validCompletion)]
pub fn valid_completion(record: &str) -> bool {
    serde_json::from_str(record).is_ok_and(|data| validation::completion(&data).is_ok())
}

/// The RRULE of a schedule given as JSON.
#[wasm_bindgen]
pub fn recurrence(schedule: &str) -> Result<String, JsError> {
    let schedule: Value = serde_json::from_str(schedule)?;
    let mut days = [false; 7];
    for day in schedule["days"].as_array().into_iter().flatten() {
        let day = day.as_u64().and_then(|day| usize::try_from(day).ok());
        *day.and_then(|day| days.get_mut(day)).ok_or(InvalidHabit)? = true;
    }
    let cadence = schedule["cadence"].as_str().unwrap_or_default();
    Ok(
        validation::recurrence(cadence, schedule["interval"].as_u64(), &days)
            .ok_or(InvalidHabit)?,
    )
}

#[wasm_bindgen]
pub struct Tracker(habits_device::Tracker);

#[wasm_bindgen]
impl Tracker {
    /// `habit` is JSON with `archived`, `schedules` and `days`, the day of each completion.
    #[wasm_bindgen(constructor)]
    pub fn new(habit: &str) -> Result<Tracker, JsError> {
        let habit: Value = serde_json::from_str(habit)?;
        let days = habit["days"]
            .as_array()
            .ok_or(InvalidHabit)?
            .iter()
            .map(|day| Ok((date(day.as_str().ok_or(InvalidHabit)?)?, 1)))
            .collect::<Result<Vec<_>, JsError>>()?;
        Ok(Self(habits_device::Tracker::new(&habit, days)?))
    }

    #[wasm_bindgen(js_name = scheduleIndex)]
    pub fn schedule_index(&self, day: &str) -> Result<Option<usize>, JsError> {
        Ok(self.0.schedule_index(date(day)?))
    }

    pub fn scheduled(&self, day: &str) -> Result<bool, JsError> {
        Ok(self.0.scheduled(date(day)?))
    }

    pub fn count(&self, day: &str) -> Result<u32, JsError> {
        Ok(self.0.count(date(day)?))
    }

    pub fn done(&self, day: &str) -> Result<bool, JsError> {
        Ok(self.0.done(date(day)?))
    }

    pub fn open(&self, day: &str, today: &str) -> Result<bool, JsError> {
        Ok(self.0.open(date(day)?, date(today)?))
    }

    pub fn slot(&self, day: &str) -> Result<bool, JsError> {
        Ok(self.0.slot(date(day)?))
    }

    pub fn due(&self, day: &str) -> Result<bool, JsError> {
        Ok(self.0.due(date(day)?))
    }

    #[wasm_bindgen(js_name = weeklyCount)]
    pub fn weekly_count(&self, day: &str) -> Result<u32, JsError> {
        Ok(self.0.weekly_count(date(day)?))
    }

    #[wasm_bindgen(js_name = nextDue)]
    pub fn next_due(&self, on: &str) -> Result<Option<String>, JsError> {
        Ok(self.0.next_due(date(on)?).map(|day| day.to_string()))
    }

    /// `[current, best]`
    pub fn streaks(&self, today: &str) -> Result<Vec<u32>, JsError> {
        let streaks = self.0.streaks(date(today)?);
        Ok(vec![streaks.current, streaks.best])
    }

    #[wasm_bindgen(js_name = atRisk)]
    pub fn at_risk(&self, today: &str) -> Result<bool, JsError> {
        Ok(self.0.at_risk(date(today)?))
    }

    #[wasm_bindgen(js_name = dayState)]
    pub fn day_state(&self, day: &str, today: &str) -> Result<String, JsError> {
        Ok(self.0.day_state(date(day)?, date(today)?).name().to_owned())
    }

    pub fn period(&self, start: &str, end: &str) -> Result<Vec<i32>, JsError> {
        Ok(totals(self.0.period(date(start)?, date(end)?)))
    }

    pub fn settled(&self, start: &str, today: &str) -> Result<Vec<i32>, JsError> {
        Ok(totals(self.0.settled(date(start)?, date(today)?)))
    }

    /// Completions by weekday, from Monday.
    pub fn frequencies(&self) -> Vec<u32> {
        self.0.frequencies().to_vec()
    }
}

/// Whether a habit belongs in the search results.
#[wasm_bindgen(js_name = matchesName)]
pub fn matches_name(name: &str, archived: bool, query: &str) -> bool {
    habits_device::matches_name(name, archived, query)
}
