use serde_json::{Value, json};

use super::*;

fn day(value: &str) -> Date {
    value.parse().expect("civil day")
}

fn schedule(starts: &str, cadence: &str, target: i64, per_day: i64) -> Value {
    json!({"starts":starts,"cadence":cadence,"target":target,"perDay":per_day})
}

fn tracker(schedules: Vec<Value>, counts: &[(&str, u32)]) -> Tracker {
    let habit = json!({"archived":false,"schedules":schedules});
    let counts = counts.iter().map(|&(date, count)| (day(date), count));
    Tracker::new(&habit, counts).expect("valid habit")
}

fn next(tracker: &Tracker, on: &str) -> Option<String> {
    tracker.next_due(day(on)).map(|date| date.to_string())
}

#[test]
fn fulfilled_week_skips_to_monday() {
    let weekly = tracker(
        vec![schedule("2026-12-01", "weekly", 2, 1)],
        &[("2026-12-14", 1), ("2026-12-15", 1)],
    );
    let (first, last) = weekly.next_due_range(day("2026-12-16")).expect("range");
    assert_eq!(first, day("2026-12-14"));
    assert_eq!(last, day("2027-12-16"));
    assert_eq!(next(&weekly, "2026-12-16").as_deref(), Some("2026-12-21"));
}

#[test]
fn weekly_credit_requires_the_daily_target() {
    let weekly = tracker(
        vec![schedule("2026-12-01", "weekly", 2, 2)],
        &[("2026-12-11", 1)],
    );
    assert_eq!(next(&weekly, "2026-12-11").as_deref(), Some("2026-12-11"));
}

#[test]
fn revision_uses_each_days_quota() {
    let reduced = |counts| {
        tracker(
            vec![
                schedule("2026-12-01", "weekly", 2, 1),
                schedule("2026-12-10", "weekly", 1, 1),
            ],
            counts,
        )
    };
    assert_eq!(
        next(&reduced(&[]), "2026-12-10").as_deref(),
        Some("2026-12-10")
    );
    assert_eq!(
        next(&reduced(&[("2026-12-07", 1)]), "2026-12-10").as_deref(),
        Some("2026-12-14")
    );
    let increased = tracker(
        vec![
            schedule("2026-12-01", "weekly", 1, 1),
            schedule("2026-12-12", "weekly", 7, 1),
        ],
        &[("2026-12-07", 1)],
    );
    assert_eq!(
        next(&increased, "2026-12-10").as_deref(),
        Some("2026-12-12")
    );
}

#[test]
fn custom_dates_follow_the_first_start_and_skip_leap_day() {
    let mut custom = schedule("2028-02-28", "custom", 1, 1);
    custom["interval"] = json!(3);
    let custom = tracker(vec![custom], &[]);
    assert_eq!(next(&custom, "2026-01-01").as_deref(), Some("2028-02-28"));
    assert_eq!(next(&custom, "2028-02-29").as_deref(), Some("2028-03-02"));
}

#[test]
fn weekdays_count_from_sunday() {
    let mut sundays = schedule("2026-12-01", "days", 1, 1);
    sundays["days"] = json!([0]);
    let sundays = tracker(vec![sundays], &[("2026-12-13", 1), ("2026-12-14", 2)]);
    assert!(sundays.scheduled(day("2026-12-13")));
    assert!(!sundays.scheduled(day("2026-12-14")));
    assert_eq!(sundays.frequencies(), [2, 0, 0, 0, 0, 0, 1]);
}

#[test]
fn success_rounds_half_up_and_needs_an_expected_day() {
    let period = |complete, expected| Period {
        completions: 0,
        expected,
        complete,
    };
    assert_eq!(period(0, 0).success(), None);
    assert_eq!(period(1, 8).success(), Some(13));
    assert_eq!(period(2, 3).success(), Some(67));
}

#[test]
fn archived_or_unscheduled_habits_are_never_due() {
    for habit in [
        json!({"archived":true,"schedules":[schedule("2026-12-01", "daily", 1, 1)]}),
        json!({"archived":false,"schedules":[]}),
    ] {
        let tracker = Tracker::new(&habit, []).expect("valid habit");
        assert!(tracker.next_due_range(day("2026-12-19")).is_none());
        assert!(tracker.next_due(day("2026-12-19")).is_none());
        assert!(!tracker.open(day("2026-12-19"), day("2026-12-19")));
    }
    for habit in [
        json!({}),
        json!({"archived":false,"schedules":[{"starts":"2026-12-01","cadence":"hourly","perDay":1}]}),
    ] {
        assert!(Tracker::new(&habit, []).is_err());
    }
}
