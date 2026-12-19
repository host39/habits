use serde_json::{Value, json};

use crate::records::{CivilDay, DueWindow};

fn schedule(starts: &str, cadence: &str, target: i64, per_day: i64) -> Value {
    json!({"starts":starts,"cadence":cadence,"target":target,"perDay":per_day})
}

fn window(schedules: Vec<Value>, on: &str) -> DueWindow {
    let habit = json!({"archived":false,"schedules":schedules});
    DueWindow::from_habit(&habit, on.parse().expect("civil day"))
        .expect("valid habit")
        .expect("due window")
}

fn counts(days: &[(&str, i64)]) -> Vec<(String, i64)> {
    days.iter()
        .map(|(day, count)| ((*day).into(), *count))
        .collect()
}

// The same weekly quota, per-day credits, and revision examples as the Habits web model.
#[test]
fn fulfilled_week_skips_to_monday() {
    let window = window(vec![schedule("2026-12-01", "weekly", 2, 1)], "2026-12-16");
    assert_eq!(window.day_range().0, "2026-12-14");
    assert_eq!(
        window
            .next(&counts(&[("2026-12-14", 1), ("2026-12-15", 1)]))
            .as_deref(),
        Some("2026-12-21")
    );
}

#[test]
fn weekly_credit_requires_the_daily_target() {
    let window = window(vec![schedule("2026-12-01", "weekly", 2, 2)], "2026-12-11");
    assert_eq!(
        window.next(&counts(&[("2026-12-11", 1)])).as_deref(),
        Some("2026-12-11")
    );
}

#[test]
fn revision_uses_each_days_quota() {
    let reduced = window(
        vec![
            schedule("2026-12-01", "weekly", 2, 1),
            schedule("2026-12-10", "weekly", 1, 1),
        ],
        "2026-12-10",
    );
    assert_eq!(reduced.next(&[]).as_deref(), Some("2026-12-10"));
    assert_eq!(
        reduced.next(&counts(&[("2026-12-07", 1)])).as_deref(),
        Some("2026-12-14")
    );
    let increased = window(
        vec![
            schedule("2026-12-01", "weekly", 1, 1),
            schedule("2026-12-12", "weekly", 7, 1),
        ],
        "2026-12-10",
    );
    assert_eq!(
        increased.next(&counts(&[("2026-12-07", 1)])).as_deref(),
        Some("2026-12-12")
    );
}

#[test]
fn custom_dates_follow_the_first_start_and_skip_leap_day() {
    let mut custom = schedule("2028-02-28", "custom", 1, 1);
    custom["interval"] = json!(3);
    assert_eq!(
        window(vec![custom.clone()], "2026-01-01")
            .next(&[])
            .as_deref(),
        Some("2028-02-28")
    );
    assert_eq!(
        window(vec![custom], "2028-02-29").next(&[]).as_deref(),
        Some("2028-03-02")
    );
}

#[test]
fn archived_or_no_schedule_has_no_window() {
    for habit in [
        json!({"archived":true,"schedules":[schedule("2026-12-01", "daily", 1, 1)]}),
        json!({"archived":false,"schedules":[]}),
    ] {
        assert!(
            DueWindow::from_habit(&habit, "2026-12-19".parse().expect("civil day"))
                .expect("valid habit")
                .is_none()
        );
    }
    for value in [
        "2026-2-01",
        "2026-02-29",
        "1899-12-31",
        "2026-12-19T13:00:00Z",
    ] {
        assert!(value.parse::<CivilDay>().is_err(), "{value}");
    }
}
