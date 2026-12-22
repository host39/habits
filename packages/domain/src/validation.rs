//! Validate complete sync records without changing client-owned data.

use jiff::civil::{Date, DateTime};
use serde_json::Value;
use url::Url;

/// Keep device-generated and derived IDs usable as one URL path segment.
pub fn valid_id(id: &str) -> bool {
    (1..=200).contains(&id.len())
        && !matches!(id, "." | "..")
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~'))
}

fn fields(data: &Value, names: &[&str]) -> bool {
    data.as_object()
        .is_some_and(|object| object.keys().all(|key| names.contains(&key.as_str())))
}

/// A calendar date from 1900 through 2100 in `YYYY-MM-DD` format.
pub fn parse_day(value: &str) -> Option<Date> {
    if value.len() != 10
        || !value.bytes().enumerate().all(|(index, byte)| match index {
            4 | 7 => byte == b'-',
            _ => byte.is_ascii_digit(),
        })
    {
        return None;
    }
    value
        .parse::<Date>()
        .ok()
        .filter(|date| (1900..=2100).contains(&date.year()))
}

fn valid_date(value: &str) -> bool {
    parse_day(value).is_some()
}

/// `YYYY-MM-DD`, `T` and `hh:mm:ss`, an optional fraction, then `Z` or `±hh:mm` (RFC 3339).
fn valid_timestamp(value: &str) -> bool {
    if value.len() > 35 || !value.is_ascii() {
        return false;
    }
    let Some((civil, rest)) = value.split_at_checked(19) else {
        return false;
    };
    let shaped = civil.bytes().enumerate().all(|(index, byte)| match index {
        4 | 7 => byte == b'-',
        10 => matches!(byte, b'T' | b't'),
        13 | 16 => byte == b':',
        _ => byte.is_ascii_digit(),
    });
    // The web client uses Date.parse, which does not support leap seconds.
    shaped && !civil.ends_with("60") && civil.parse::<DateTime>().is_ok() && valid_suffix(rest)
}

/// The fraction and offset that follow the seconds of a timestamp.
fn valid_suffix(rest: &str) -> bool {
    let zone = match rest.strip_prefix('.') {
        Some(fraction) => {
            let zone = fraction.trim_start_matches(|symbol: char| symbol.is_ascii_digit());
            if zone.len() == fraction.len() {
                return false;
            }
            zone
        }
        None => rest,
    };
    match zone.as_bytes() {
        [b'Z' | b'z'] => true,
        [b'+' | b'-', hours @ .., b':', b'0'..=b'5', b'0'..=b'9'] => {
            matches!(hours, [b'0' | b'1', b'0'..=b'9'] | [b'2', b'0'..=b'3'])
        }
        _ => false,
    }
}

pub fn completion(data: &Value) -> Result<(), &'static str> {
    if !fields(data, &["id", "habitId", "day", "recordedAt"]) {
        return Err("completion");
    }
    for key in ["id", "habitId"] {
        if !data[key].as_str().is_some_and(valid_id) {
            return Err(key);
        }
    }
    if !data["day"].as_str().is_some_and(valid_date) {
        return Err("day");
    }
    if !data["recordedAt"].as_str().is_some_and(valid_timestamp) {
        return Err("recordedAt");
    }
    Ok(())
}

pub fn habit(data: &Value) -> Result<(), &'static str> {
    if !fields(
        data,
        &[
            "id",
            "name",
            "group",
            "archived",
            "reminder",
            "schedules",
            "links",
        ],
    ) {
        return Err("habit");
    }
    if !data["id"].as_str().is_some_and(valid_id) {
        return Err("id");
    }
    let name = data["name"].as_str().ok_or("name")?;
    if name
        .trim_matches(|ch: char| ch.is_whitespace() || ch == '\u{feff}')
        .is_empty()
        || name.encode_utf16().count() > 120
        || name.chars().any(char::is_control)
    {
        return Err("name");
    }
    if !matches!(data["group"].as_str(), Some("Health" | "Mind" | "Home")) {
        return Err("group");
    }
    if !data["archived"].is_boolean() {
        return Err("archived");
    }
    if let Some(reminder) = data.get("reminder") {
        let time = reminder.as_str().ok_or("reminder")?;
        if !matches!(
            time.as_bytes(),
            [b'0'..=b'2', b'0'..=b'9', b':', b'0'..=b'5', b'0'..=b'9']
        ) || time > "23:59"
        {
            return Err("reminder");
        }
    }
    let schedules = data["schedules"].as_array().ok_or("schedules")?;
    if !(1..=3660).contains(&schedules.len()) {
        return Err("schedules");
    }
    let mut previous = "";
    for entry in schedules {
        let starts = entry["starts"].as_str().ok_or("starts")?;
        if !valid_date(starts) || starts <= previous {
            return Err("starts");
        }
        schedule(entry)?;
        previous = starts;
    }
    if let Some(links) = data.get("links") {
        let links = links.as_array().ok_or("links")?;
        if links.len() > 32
            || !links
                .iter()
                .enumerate()
                .all(|(index, link)| valid_link(link) && !links[..index].contains(link))
        {
            return Err("links");
        }
    }
    Ok(())
}

fn schedule(entry: &Value) -> Result<(), &'static str> {
    if !fields(
        entry,
        &[
            "starts", "cadence", "days", "target", "perDay", "interval", "rule",
        ],
    ) {
        return Err("schedules");
    }
    if !matches!(entry["target"].as_u64(), Some(1..=7)) {
        return Err("target");
    }
    if !matches!(entry["perDay"].as_u64(), Some(1..=20)) {
        return Err("perDay");
    }
    let interval = entry
        .get("interval")
        .map(|value| {
            value
                .as_u64()
                .filter(|days| (1..=365).contains(days))
                .ok_or("interval")
        })
        .transpose()?;
    let days = entry["days"].as_array().ok_or("days")?;
    if days.len() > 7 || (entry["cadence"] == "days" && days.is_empty()) {
        return Err("days");
    }
    let mut selected = [false; 7];
    for day in days {
        let index = day.as_u64().filter(|day| *day <= 6).ok_or("days")? as usize;
        if selected[index] {
            return Err("days");
        }
        selected[index] = true;
    }
    let rule = entry["rule"].as_str().ok_or("rule")?;
    let cadence = entry["cadence"].as_str().ok_or("cadence")?;
    if cadence == "custom" && interval.is_none() {
        return Err("interval");
    }
    if recurrence(cadence, interval, &selected).ok_or("cadence")? != rule {
        return Err("rule");
    }
    Ok(())
}

/// The RRULE of a cadence, or none for an unknown cadence or a custom one without its interval.
/// Weekdays are indexed from Sunday and written in Monday-first order.
pub fn recurrence(cadence: &str, interval: Option<u64>, days: &[bool; 7]) -> Option<String> {
    let interval = match cadence {
        "daily" => 1,
        "alternate" => 2,
        "custom" => interval?,
        "weekly" => return Some("FREQ=WEEKLY".to_owned()),
        "days" => {
            let weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
            let days = [1, 2, 3, 4, 5, 6, 0]
                .into_iter()
                .filter(|&day| days[day])
                .map(|day| weekdays[day])
                .collect::<Vec<_>>()
                .join(",");
            return Some(format!("FREQ=WEEKLY;BYDAY={days}"));
        }
        _ => return None,
    };
    Some(match interval {
        1 => "FREQ=DAILY".to_owned(),
        count => format!("FREQ=DAILY;INTERVAL={count}"),
    })
}

fn valid_link(link: &Value) -> bool {
    fields(link, &["app", "server", "id"])
        && matches!(
            link["app"].as_str(),
            Some("taskies" | "milestones" | "habits")
        )
        && link["id"].as_str().is_some_and(|id| {
            !id.trim().is_empty() && id.chars().count() <= 200 && !id.chars().any(char::is_control)
        })
        && link["server"].as_str().is_some_and(valid_server)
}

// Only validate syntax. The server never resolves or contacts linked accounts.
fn valid_server(server: &str) -> bool {
    if server.len() > 2048 || server.ends_with('/') {
        return false;
    }
    let Ok(url) = Url::parse(server) else {
        return false;
    };
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    (url.scheme() == "https" || (local && url.scheme() == "http"))
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.as_str().trim_end_matches('/') == server
}

#[cfg(test)]
mod tests;
