# Habit Statistics

The frontend stores dated schedule revisions and completion events. Each event carries its assigned local day and the time it was recorded. The calendar, totals, next due date, percentages and streaks are recalculated from those records.

## Counting Rules

- **Schedule.** The latest revision effective on a date determines its daily target. Editing a schedule takes effect today or on its future start date. Earlier days keep their original rules. Alternate and custom intervals count calendar days from the revision start.
- **Daily streak.** Each scheduled day that reaches its target adds one. A missed scheduled day breaks the streak when that day closes. Days off have no effect. The day closes at local midnight unless the user changes Day Ends At.
- **Weekly streak.** A weekly rule stores a separate target of 1–7 distinct days. Each day reaching its daily target earns one credit up to that goal. A miss counts only when every remaining day through Sunday is needed. A partial first week can require at most the days available. A later schedule edit preserves earlier credits and expired slots. An unfinished week stays open through Sunday. Switching between day and week units starts a new run. Best streak uses the current unit.
- **Success.** Divide successful scheduled days by scheduled days in the period and round to a whole percent. For flexible goals, use credited and expired slots through the selected date. Each slot belongs to one date, including across month and year boundaries. Today counts once it is done, because an open day is not a miss yet. An empty denominator displays a dash. This Week shows progress against the full Monday–Sunday goal.
- **Totals and corrections.** Week, month, quarter and year totals and frequency charts count every event, including extra events on days off. The calendar credits a scheduled day once. Select a past day in the tracker or the year planner to add or undo its events, on or after the start date. Future entries are blocked.

## Exercise Example

Exercise requires two completions each Monday, Wednesday and Friday starting December 7, 2026. By Sunday, December 13, the calendar shows two events on Monday, one on Wednesday and two on Friday. Five events produce two successful days out of three, 67% success and a one-day streak. Correcting Wednesday to two events yields six events, 100% success and a three-day streak. Monday, December 14 is next. The exercise regression in [the frontend tests](../../apps/web/tests/habits.test.mjs) checks both results and undo.

## Open Decisions

Sync preserves each event’s assigned calendar day and recording instant independently. Travelling or changing a device’s time zone does not move earlier completions to another day. Keep weekly accounting Monday–Sunday when changing the display order of the calendar.
