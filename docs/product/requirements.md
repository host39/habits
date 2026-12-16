# Product Requirements

## The product

Habits helps the user repeatedly do something they care about and understand the pattern over time. The main audience is someone tracking a personal habit such as exercising, not a team assigning tasks. It should be useful on the web and on Android and iOS without setting up either Taskies or Milestones. A desktop app is not needed for the initial scope.

### Additional project details

- Build a simple web app plus Android and iOS; no desktop app initially. The current name is Habits. Request reference screenshots from the owner at implementation if needed.

## Track and understand a habit

- Create a habit and set a cadence that matches real life, such as daily or every other day. It should be clear what is due, what has been done and when it is next expected. Mark a completion quickly; the underlying record needs the habit and when it happened, not a full project record.
- See dates of successful activity in a calendar or contribution-style view, current and past streaks, frequencies, total completions and a meaningful success percentage. Look at week, month, quarter and year summaries. Decide how missed days, changes in cadence and corrections affect streaks and percentages before treating them as fixed metrics.
- Make these figures answer practical questions: “Did I exercise three times this week?”, “Which days did I do it?” and “How consistent have I been this month?” The existing phone tracker is a feature reference, not a visual spec.

### Additional project details

- Create habits and configure recurrence (daily, alternate days and other frequency types). Record each completed event with its date/time and derive counts. Display completion percentages (e.g. monthly/yearly), totals by week/month/quarter/year, a GitHub-style calendar of successful days, streaks and frequency charts.

## Use it with the suite

- Optionally surface the schedule in Taskies. Completing the habit in Habits updates the associated daily task and advances the schedule. Do not interpret a single recurring completion as permanently finishing the habit or count it twice because the apps are linked.
- A Milestones task or subtask can be connected to the habit. The plan can show the total number and link back to the full history in Habits. Milestones does not need to replicate streaks or frequency charts.

### Additional project details

- Optionally mirror scheduled habits into Taskies; completing today records the event, updates Taskies and rolls the due date to the next occurrence. Allow a Milestones task or subtask to link to a habit and display its total count with a link to dates and frequency in Habits. Do not require shared use of all three apps.

## What to validate

Create an exercise habit, mark several days, and check that the calendar, count, percentage and next occurrence agree. Repeat with Taskies linked; ensure that a completion appears in daily work without creating two records for the same event.
