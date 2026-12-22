//! What a habit's schedules and completions mean on each day.

use std::collections::BTreeMap;
use std::fmt;

use jiff::{ToSpan, civil::Date};
use serde_json::Value;

use crate::validation::parse_day;

/// Completions one day can hold.
pub const MAX_PER_DAY: u32 = 20;
/// The longest supported interval. A fulfilled weekly goal opens again next Monday.
const SEARCH_DAYS: i64 = 365;

/// The habit does not have the shape that `validation::habit` accepts.
#[derive(Debug)]
pub struct InvalidHabit;

impl fmt::Display for InvalidHabit {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("Invalid habit schedule.")
    }
}

impl std::error::Error for InvalidHabit {}

enum Cadence {
    Interval(i32),
    /// Indexed from Sunday.
    Days([bool; 7]),
    Weekly(usize),
}

struct Schedule {
    starts: Date,
    cadence: Cadence,
    per_day: u32,
}

impl Schedule {
    fn read(value: &Value) -> Option<Self> {
        let integer = |key: &str| value[key].as_u64().and_then(|n| u32::try_from(n).ok());
        let cadence = match value["cadence"].as_str()? {
            "daily" => Cadence::Interval(1),
            "alternate" => Cadence::Interval(2),
            "custom" => Cadence::Interval(
                integer("interval")
                    .filter(|days| (1..=365).contains(days))
                    .and_then(|days| i32::try_from(days).ok())?,
            ),
            "days" => {
                let mut selected = [false; 7];
                for day in value["days"].as_array()? {
                    let day = usize::try_from(day.as_u64()?).ok()?;
                    *selected.get_mut(day)? = true;
                }
                Cadence::Days(selected)
            }
            "weekly" => Cadence::Weekly(usize::try_from(integer("target")?).ok()?),
            _ => return None,
        };
        Some(Self {
            starts: value["starts"].as_str().and_then(parse_day)?,
            cadence,
            per_day: integer("perDay")?,
        })
    }

    fn weekly(&self) -> bool {
        matches!(self.cadence, Cadence::Weekly(_))
    }
}

/// How one day looks in the tracker. A weekly goal has no due day, so its open days are off.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DayState {
    Blank,
    Off,
    Missed,
    Partial,
    Done,
    Due,
    DuePartial,
    DoneToday,
    Upcoming,
}

impl DayState {
    pub fn name(self) -> &'static str {
        match self {
            Self::Blank => "blank",
            Self::Off => "off",
            Self::Missed => "missed",
            Self::Partial => "partial",
            Self::Done => "done",
            Self::Due => "due",
            Self::DuePartial => "due-partial",
            Self::DoneToday => "done-today",
            Self::Upcoming => "upcoming",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Streaks {
    pub current: u32,
    pub best: u32,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Period {
    pub completions: u32,
    pub expected: u32,
    pub complete: u32,
}

impl Period {
    /// Rounded percentage of the expected days, or none when nothing was expected.
    pub fn success(&self) -> Option<u32> {
        (self.expected > 0).then(|| (200 * self.complete + self.expected) / (2 * self.expected))
    }
}

/// One week of a weekly goal, up to the last day that counts for it.
struct Week {
    end: Date,
    credits: Vec<Date>,
    missing: Vec<Date>,
    fulfilled: bool,
}

/// One habit with the number of completions on each day.
pub struct Tracker {
    archived: bool,
    schedules: Vec<Schedule>,
    counts: BTreeMap<Date, u32>,
}

fn monday(day: Date) -> Date {
    day - day.weekday().to_monday_zero_offset().days()
}

fn between(from: Date, to: Date) -> i32 {
    (to - from).get_days()
}

impl Tracker {
    /// Reads the `archived` and `schedules` fields of a stored habit.
    pub fn new(
        habit: &Value,
        counts: impl IntoIterator<Item = (Date, u32)>,
    ) -> Result<Self, InvalidHabit> {
        let schedules = habit["schedules"].as_array().ok_or(InvalidHabit)?;
        let mut totals = BTreeMap::new();
        for (day, count) in counts {
            *totals.entry(day).or_default() += count;
        }
        Ok(Self {
            archived: habit["archived"].as_bool().ok_or(InvalidHabit)?,
            schedules: schedules
                .iter()
                .map(|entry| Schedule::read(entry).ok_or(InvalidHabit))
                .collect::<Result<_, _>>()?,
            counts: totals,
        })
    }

    /// The position of the schedule that applies on this day.
    pub fn schedule_index(&self, day: Date) -> Option<usize> {
        self.schedules
            .partition_point(|entry| entry.starts <= day)
            .checked_sub(1)
    }

    fn schedule_at(&self, day: Date) -> Option<&Schedule> {
        self.schedule_index(day).map(|index| &self.schedules[index])
    }

    fn weekly_at(&self, day: Date) -> bool {
        self.schedule_at(day).is_some_and(Schedule::weekly)
    }

    pub fn count(&self, day: Date) -> u32 {
        self.counts.get(&day).copied().unwrap_or(0)
    }

    pub fn done(&self, day: Date) -> bool {
        self.schedule_at(day)
            .is_some_and(|schedule| self.count(day) >= schedule.per_day)
    }

    /// Whether another completion can be recorded on this day.
    pub fn open(&self, day: Date, today: Date) -> bool {
        !self.archived
            && day <= today
            && self.schedule_index(day).is_some()
            && self.count(day) < MAX_PER_DAY
    }

    pub fn scheduled(&self, day: Date) -> bool {
        self.schedule_at(day)
            .is_some_and(|schedule| match &schedule.cadence {
                Cadence::Interval(interval) => between(schedule.starts, day) % interval == 0,
                Cadence::Days(days) => days[day.weekday().to_sunday_zero_offset() as usize],
                Cadence::Weekly(_) => true,
            })
    }

    /// Applies each date's rule in order so a later revision cannot rewrite an earlier slot.
    fn week(&self, day: Date, through: Date) -> Week {
        let first = monday(day);
        let sunday = first + 6.days();
        let mut start = day;
        while start > first && self.weekly_at(start - 1.day()) {
            start -= 1.day();
        }
        let mut week = Week {
            end: start,
            credits: Vec::new(),
            missing: Vec::new(),
            fulfilled: false,
        };
        let mut date = start;
        while date <= through && date <= sunday {
            let Some(Cadence::Weekly(target)) = self.schedule_at(date).map(|entry| &entry.cadence)
            else {
                break;
            };
            week.end = date;
            // A slot expires only when every date left through Sunday is needed.
            let available = usize::try_from(1 + between(date, sunday)).unwrap_or(0);
            let outstanding = available.min(target.saturating_sub(week.credits.len()));
            if outstanding > 0 && self.done(date) {
                week.credits.push(date);
            } else if outstanding == available {
                week.missing.push(date);
            }
            week.fulfilled =
                week.missing.is_empty() && (week.credits.len() >= *target || date == sunday);
            date += 1.day();
        }
        week
    }

    /// Whether the day counts towards success: a due day, or the slot of a weekly goal.
    pub fn slot(&self, day: Date) -> bool {
        if !self.weekly_at(day) {
            return self.scheduled(day);
        }
        let week = self.week(day, day);
        week.credits.contains(&day) || week.missing.contains(&day)
    }

    /// Days done so far in the week of `day`.
    pub fn weekly_count(&self, day: Date) -> u32 {
        let total = if self.weekly_at(day) {
            self.week(day, day).credits.len()
        } else {
            let first = monday(day);
            (0..=between(first, day))
                .filter(|&offset| self.done(first + offset.days()))
                .count()
        };
        u32::try_from(total).unwrap_or(u32::MAX)
    }

    pub fn due(&self, day: Date) -> bool {
        match self.schedule_at(day).map(|entry| &entry.cadence) {
            Some(Cadence::Weekly(target)) => {
                let credits = self.week(day, day).credits;
                credits.len() < *target || credits.contains(&day)
            }
            _ => self.scheduled(day),
        }
    }

    fn search_start(&self, on: Date) -> Option<Date> {
        let first = self.schedules.first().filter(|_| !self.archived)?;
        Some(on.max(first.starts))
    }

    /// The days whose completions decide [`Self::next_due`]. The first candidate can depend on as
    /// many as six earlier days of its week.
    pub fn next_due_range(&self, on: Date) -> Option<(Date, Date)> {
        self.search_start(on)
            .map(|start| (monday(start), start + SEARCH_DAYS.days()))
    }

    /// The first open day from `on`.
    pub fn next_due(&self, on: Date) -> Option<Date> {
        let start = self.search_start(on)?;
        (0..=SEARCH_DAYS)
            .map(|offset| start + offset.days())
            .find(|&day| !self.done(day) && self.due(day))
    }

    /// Counted in weeks while the current goal is weekly, else in scheduled days.
    pub fn streaks(&self, today: Date) -> Streaks {
        let mut streaks = Streaks::default();
        let Some(first) = self.schedules.first().filter(|_| !self.counts.is_empty()) else {
            return streaks;
        };
        let weekly = self.weekly_at(today);
        let mut date = first.starts;
        while date <= today {
            let next = if self.weekly_at(date) != weekly {
                streaks.current = 0;
                date
            } else if self.scheduled(date) {
                let (end, fulfilled) = if weekly {
                    let week = self.week(date, today);
                    (week.end, week.fulfilled)
                } else {
                    (date, self.done(date))
                };
                if fulfilled {
                    streaks.current += 1;
                } else if end < today {
                    streaks.current = 0;
                }
                streaks.best = streaks.best.max(streaks.current);
                end
            } else {
                date
            };
            date = next + 1.day();
        }
        streaks
    }

    /// A running streak that ends with this day unless the habit is done.
    pub fn at_risk(&self, today: Date) -> bool {
        self.slot(today) && !self.done(today) && self.streaks(today).current > 0
    }

    pub fn day_state(&self, day: Date, today: Date) -> DayState {
        let Some(schedule) = self.schedule_at(day) else {
            return DayState::Blank;
        };
        let expected = !schedule.weekly() && self.scheduled(day);
        let now = day == today;
        if day > today {
            return if expected && !self.archived {
                DayState::Upcoming
            } else {
                DayState::Blank
            };
        }
        match (self.done(day), self.count(day) > 0) {
            (true, _) if now => DayState::DoneToday,
            (true, _) => DayState::Done,
            (_, true) if now => DayState::DuePartial,
            (_, true) => DayState::Partial,
            _ if !expected => DayState::Off,
            _ if !now => DayState::Missed,
            _ if self.archived => DayState::Off,
            _ => DayState::Due,
        }
    }

    pub fn period(&self, start: Date, end: Date) -> Period {
        let mut period = Period::default();
        if start > end {
            return period;
        }
        let within = |day: &&Date| (start..=end).contains(*day);
        let total = |days: usize| u32::try_from(days).unwrap_or(u32::MAX);
        period.completions = self.counts.range(start..=end).map(|(_, count)| count).sum();
        let mut day = self
            .schedules
            .first()
            .map_or(start, |first| first.starts.max(start));
        while day <= end {
            if self.weekly_at(day) {
                let week = self.week(day, end);
                let credits = total(week.credits.iter().filter(within).count());
                period.complete += credits;
                period.expected += credits + total(week.missing.iter().filter(within).count());
                day = week.end;
            } else if self.scheduled(day) {
                period.expected += 1;
                period.complete += u32::from(self.done(day));
            }
            day += 1.day();
        }
        period
    }

    /// Totals up to today. Today counts once it is done, because an open day is not a miss yet.
    pub fn settled(&self, start: Date, today: Date) -> Period {
        let end = if self.done(today) {
            today
        } else {
            today - 1.day()
        };
        self.period(start, end)
    }

    /// Completions by weekday, from Monday.
    pub fn frequencies(&self) -> [u32; 7] {
        let mut result = [0; 7];
        for (day, count) in &self.counts {
            result[day.weekday().to_monday_zero_offset() as usize] += count;
        }
        result
    }
}

#[cfg(test)]
mod tests;
