# Habits: The Idea

## The Idea

Make habit formation easy to understand at a glance. Habits helps a person repeatedly do something they care about, such as exercising, and see the pattern over time. It records completion events and derives useful feedback without requiring a project or task manager. The owner's existing phone habit tracker is a behavioral reference, not a UI to copy. Taskies is the primary integration, and Milestones only needs the summary and a route to the details.

[Product requirements](./product/requirements.md) hold the detail, and the [roadmap](./roadmap.md) holds progress.

## Who Uses It

| Role | May |
| --- | --- |
| Person with no account | Track habits stored on the device |
| Account holder | Sync their own habits through a hosted server and connect apps to it |
| Operator and administrator | Host the server and manage accounts |

It serves personal habits, not a team assigning tasks.

## What It Does

1. A person must be able to create a habit with a cadence that matches real life, such as daily or every other day.
2. A person must be able to tell what is due, what has been done and when it is next expected.
3. A person must be able to mark a completion quickly.
4. A person must be able to see successful days in a calendar, current and past streaks, frequency charts, totals and a success percentage.
5. A person must be able to review week, month, quarter and year summaries and answer questions such as "Did I exercise three times this week?"
6. A person must be able to correct past days.
7. A scheduled habit must be able to appear in Taskies, where one completion records one event and advances the schedule.
8. A Milestones task or subtask must be able to link to a habit and show its total count with a link to the history.
9. An assistant must be able to read habit summaries for an authorized account.

## Rules

- A completion record needs the habit and when it happened, not a project record.
- One recurring completion never finishes the habit, and linked apps never count it twice.
- Milestones does not replicate streaks or frequency charts.
- [Habit statistics](./product/metrics.md) defines missed days, schedule changes, corrections and percentages.
- By default the server may open an account for authorized work. A person can restrict it to their own devices, which blocks the hosted assistant connection ([ADR-006](./adr/006-end-to-end-encryption.md)).

## Platforms and Constraints

- Web, Android and desktop, without requiring Taskies or Milestones. macOS and Windows follow [platform scope](../.claude/skills/ship-change/PLATFORMS.md).
- Offline use on the device, and a self-hosted server for accounts.
- Hosted records are encrypted before they are sent.

## Not Doing

- Team task assignment.
- A copy of the existing phone tracker's look.
- iPhone and iPad apps.

## Later

- The verified Taskies connection ([roadmap](./roadmap.md)).

## Assumptions

- "Team" features stay out of scope beyond what account administration needs.

## Open Questions

- Should the desktop and Android apps sign in and sync, or stay local?
- Must reminders arrive while Habits is closed? Today they appear while it is open.
- Which interface languages and accessibility level should Habits meet?

## Words

| Term | Meaning |
| --- | --- |
| Habit | Something a person wants to repeat, with a schedule |
| Completion | A recorded event for a habit on a local day |
| Schedule revision | The cadence that applies from a date onward |
| Streak | Consecutive successful scheduled days or weeks |

## What to Validate

1. Create an exercise habit, mark several days, and check that calendar, count, percentage and next occurrence agree.
2. Repeat with Taskies linked and see the completion in daily work without two records for one event.
3. Link a habit from Milestones and follow the link from the total to its history.
