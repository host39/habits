//! Habit rules, used by the server directly and by the clients as WebAssembly (`packages/wasm`).
//! No IO and no clock: callers pass the dates.

mod tracker;
pub mod validation;

pub use jiff::civil::Date;

pub use crate::tracker::{DayState, InvalidHabit, MAX_PER_DAY, Period, Streaks, Tracker};
