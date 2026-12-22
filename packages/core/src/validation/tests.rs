use super::*;

use serde_json::json;

fn daily() -> Value {
    json!({
        "id": "28ea97916268d4316b1f801df25e1f65",
        "name": "Exercise",
        "group": "Health",
        "archived": false,
        "schedules": [{
            "starts": "2024-02-29", "cadence": "daily", "days": [1, 2, 3, 4, 5],
            "target": 3, "perDay": 1, "rule": "FREQ=DAILY"
        }]
    })
}

fn event() -> Value {
    json!({
        "id": "habits-exercise-2024-02-29", "habitId": "exercise",
        "day": "2024-02-29", "recordedAt": "2024-03-01T03:04:05.678Z"
    })
}

#[test]
fn ids_fit_one_segment() {
    assert!(valid_id(&"a".repeat(200)));
    assert!(valid_id("habits-abc_DEF.123~"));
    assert!(!valid_id(&"a".repeat(201)));
    for id in ["", ".", "..", "a/b", "a b", "a?b", "#", "%2f", "x\0"] {
        assert!(!valid_id(id));
    }
}

#[test]
fn habit_requires_web_fields_and_separate_events() {
    let mut data = daily();
    assert_eq!(habit(&data), Ok(()));
    data["name"] = json!("🌱".repeat(60));
    data["reminder"] = json!("23:59");
    assert_eq!(habit(&data), Ok(()));
    for (field, value) in [
        ("name", json!("🌱".repeat(61))),
        ("name", json!("  ")),
        ("name", json!("\u{feff}")),
        ("name", json!("a\0b")),
        ("id", json!("..")),
        ("group", json!("Other")),
        ("archived", json!("false")),
        ("reminder", json!(null)),
        ("reminder", json!("24:00")),
        ("reminder", json!("1:00")),
        ("reminder", json!("09:60")),
        ("completions", json!([])),
        ("schedules", json!([])),
        ("schedules", json!([null])),
    ] {
        let mut invalid = data.clone();
        invalid[field] = value;
        assert!(habit(&invalid).is_err(), "{field}");
    }
}

#[test]
fn schedules_need_increasing_calendar_dates() {
    let mut data = daily();
    let next = data["schedules"][0].clone();
    data["schedules"].as_array_mut().unwrap().push(next);
    for date in [
        "2024-02-29",
        "2024-02-28",
        "2024-04-31",
        "2101-01-01",
        "2024-3-01",
    ] {
        data["schedules"][1]["starts"] = json!(date);
        assert_eq!(habit(&data), Err("starts"));
    }
    data["schedules"][1]["starts"] = json!("2100-12-31");
    assert_eq!(habit(&data), Ok(()));
}

#[test]
fn rules_follow_the_active_cadence() {
    let mut data = daily();
    let entry = &mut data["schedules"][0];
    entry["days"] = json!([0, 5, 1]);
    for (cadence, rule) in [
        ("daily", "FREQ=DAILY"),
        ("weekly", "FREQ=WEEKLY"),
        ("alternate", "FREQ=DAILY;INTERVAL=2"),
        ("days", "FREQ=WEEKLY;BYDAY=MO,FR,SU"),
    ] {
        entry["cadence"] = json!(cadence);
        entry["rule"] = json!(rule);
        assert_eq!(schedule(entry), Ok(()));
        entry["rule"] = json!("FREQ=WEEKLY;BYDAY=SU,FR,MO");
        assert_eq!(schedule(entry), Err("rule"));
    }
    entry["cadence"] = json!("custom");
    assert_eq!(schedule(entry), Err("interval"));
    entry["interval"] = json!(1);
    entry["rule"] = json!("FREQ=DAILY");
    assert_eq!(schedule(entry), Ok(()));
    entry["interval"] = json!(365);
    entry["rule"] = json!("FREQ=DAILY;INTERVAL=365");
    assert_eq!(schedule(entry), Ok(()));
}

#[test]
fn schedules_reject_bad_limits_and_extra_fields() {
    let mut data = daily();
    let entry = &mut data["schedules"][0];
    entry["cadence"] = json!("days");
    entry["rule"] = json!("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    assert_eq!(schedule(entry), Ok(()));
    for (field, value) in [
        ("cadence", json!("monthly")),
        ("target", json!(8)),
        ("target", json!(0)),
        ("perDay", json!(21)),
        ("perDay", json!(1.5)),
        ("interval", json!(null)),
        ("interval", json!(366)),
        ("interval", json!(0)),
        ("days", json!([1, 1, 2, 3, 4, 5])),
        ("days", json!([7])),
        ("days", json!([])),
        ("unknown", json!(1)),
    ] {
        let mut invalid = entry.clone();
        invalid[field] = value;
        assert!(schedule(&invalid).is_err(), "{field}");
    }
}

#[test]
fn completion_requires_parent_date_and_instant() {
    let mut data = event();
    assert_eq!(completion(&data), Ok(()));
    for instant in [
        "2024-02-29T23:00:00-05:30",
        "2024-02-29t23:00:00z",
        "2024-02-29T23:00:00.123456789012Z",
        "2024-02-29T23:00:00.5+23:59",
    ] {
        data["recordedAt"] = json!(instant);
        assert_eq!(completion(&data), Ok(()), "{instant}");
    }
    for (field, value) in [
        ("habitId", json!("")),
        ("id", json!(null)),
        ("day", json!("1900-02-29")),
        ("day", json!("1899-12-31")),
        ("recordedAt", json!("2024-02-29")),
        ("recordedAt", json!("2024-02-29T11:00:00")),
        ("recordedAt", json!("2024-02-29 11:00:00Z")),
        ("recordedAt", json!("2024-02-29T11:00:60Z")),
        ("recordedAt", json!("2024-02-30T11:00:00Z")),
        ("recordedAt", json!("2024-02-29T24:00:00Z")),
        ("recordedAt", json!("2024-02-29T11:60:00Z")),
        ("recordedAt", json!("2024-02-29T11:00Z")),
        ("recordedAt", json!("2024-02-29T11:00:00.Z")),
        ("recordedAt", json!("2024-02-29T11:00:00+24:00")),
        ("recordedAt", json!("2024-02-29T11:00:00+05:60")),
        ("recordedAt", json!("2024-02-29T11:00:00+0530")),
        ("recordedAt", json!("2024-02-29T11:00:00Z[UTC]")),
        ("server", json!("unknown")),
    ] {
        let mut invalid = data.clone();
        invalid[field] = value;
        assert!(completion(&invalid).is_err(), "{field}");
    }
}

#[test]
fn links_only_contain_a_suite_record_and_server_base() {
    let mut data = daily();
    let link =
        json!({"app":"taskies", "server":"https://tasks.example.org/base", "id":"habits-123"});
    data["links"] = json!([link]);
    for server in [
        "https://tasks.example.org/base",
        "http://localhost:3000",
        "http://127.0.0.1",
        "http://[::1]:4000",
        &format!("https://example.test/{}", "a".repeat(2027)),
    ] {
        data["links"][0]["server"] = json!(server);
        assert_eq!(habit(&data), Ok(()), "{server}");
    }
    for server in [
        "http://tasks.example.org",
        "http://127.0.0.2",
        "https://TASKS.example.org",
        "https://tasks.example.org:443",
        "https://tasks.example.org/",
        "https://tasks.example.org/base/",
        "https://tasks.example.org/../base",
        "https://@tasks.example.org",
        "https://tasks.example.org?",
        "https://tasks.example.org#",
        &format!("https://example.test/{}", "a".repeat(2028)),
        "file:///tmp",
        "javascript:alert(1)",
        "https://",
        "https:tasks.example.org",
        "https://user:pass@tasks.example.org",
        "https://tasks.example.org?token=x",
        "https://tasks.example.org/#test",
        "https://tasks.example.org/\n",
    ] {
        data["links"][0]["server"] = json!(server);
        assert_eq!(habit(&data), Err("links"), "{server}");
    }
    for (field, value) in [
        ("app", "other"),
        ("id", "a\nb"),
        ("id", "  \u{2003}"),
        ("token", "unknown"),
    ] {
        data["links"] = json!([link]);
        data["links"][0][field] = json!(value);
        assert_eq!(habit(&data), Err("links"));
    }
    data["links"] = json!([link]);
    data["links"][0]["id"] = json!("tasks/a b");
    assert_eq!(habit(&data), Ok(()));
    data["links"] = json!([link, link]);
    assert_eq!(habit(&data), Err("links"));
    data["links"] = Value::Array(
        (0..33)
            .map(
                |id| json!({"app":"taskies", "server":"https://example.test", "id":id.to_string()}),
            )
            .collect(),
    );
    assert_eq!(habit(&data), Err("links"));
}
