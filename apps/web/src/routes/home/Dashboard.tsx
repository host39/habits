import {
  count,
  done,
  due,
  type Habit,
  monday,
  nextDue,
  period,
  scheduleAt,
  shiftDay,
  success,
  weekday,
} from "@web/habits/model";
import type { Preferences } from "@web/habits/preferences";
import { Activity, MiniMap } from "@web/routes/home/Activity";
import {
  type Change,
  cadence,
  format,
  groups,
  percentage,
  quantity,
  run,
  weekdays,
  weekProgress,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { memo } from "react";

type ListProps = {
  habits: Habit[];
  today: string;
  group: string;
  setGroup: (group: string) => void;
  query?: string;
  open: (habit: Habit) => void;
  archived?: boolean;
};
export function AllHabits({
  habits,
  today,
  group,
  setGroup,
  query = "",
  open,
  archived = false,
}: ListProps) {
  const filtered = habits.filter(
    (habit) =>
      (group === "All" || habit.group === group) &&
      habit.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <section aria-label={archived ? "Archived Habits" : "All Habits"} className="card all-habits">
      <div className="between list-title">
        <h2>{archived ? "Archived Habits" : "All Habits"}</h2>
        <span>
          {habits.length} {archived ? "Archived" : "Active"}
        </span>
      </div>
      <div className="filters">
        {["All", ...groups].map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={group === item}
            onClick={() => setGroup(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="list-items">
        {filtered.map((habit) => (
          <ListItem key={habit.id} habit={habit} today={today} open={open} />
        ))}
        {!filtered.length && (
          <p className="empty">
            {habits.length
              ? "No Matching Habits"
              : archived
                ? "No Archived Habits"
                : "No Habits Yet"}
          </p>
        )}
      </div>
    </section>
  );
}
const ListItem = memo(function ListItem({
  habit,
  today,
  open,
}: {
  habit: Habit;
  today: string;
  open: (habit: Habit) => void;
}) {
  const stats = run(habit, today);
  return (
    <button type="button" className="habit-item" onClick={() => open(habit)}>
      <span className="habit-name">
        <strong>{habit.name}</strong>
        <small>
          {cadence(habit)}
          <span className="phone">
            {" "}
            · {stats.current} {stats.unit} Streak
          </span>
        </small>
      </span>
      <MiniMap habit={habit} today={today} />
      <span className="item-total">
        <strong>{percentage(success(habit, today))}</strong>
        <small>
          {stats.current} {stats.short}
        </small>
      </span>
    </button>
  );
});

function DueRow({
  habit,
  today,
  open,
  change,
}: {
  habit: Habit;
  today: string;
  open: (habit: Habit) => void;
  change: Change;
}) {
  const schedule = scheduleAt(habit, today);
  if (!schedule) return null;
  const completed = done(habit, today);

  const stats = run(habit, today);
  const progress = weekProgress([habit], today);
  const daily = `${count(habit, today)} Of ${schedule.perDay}`;
  const label = completed
    ? "Done, Undo"
    : schedule.perDay > 1
      ? `Mark Done, ${daily}`
      : "Mark Done";
  const streak = `${stats.current} ${stats.unit} Streak`;
  const mobile =
    schedule.perDay > 1
      ? `${daily} Today`
      : schedule.cadence === "weekly"
        ? `${progress.complete} Of ${progress.expected} This Week`
        : stats.current
          ? streak
          : cadence(habit);
  return (
    <div className="due-row">
      <button type="button" className="habit-name plain" onClick={() => open(habit)}>
        <strong>{habit.name}</strong>
        <small className="wide">
          {cadence(habit)} · {streak}
        </small>
        <small className="phone">{mobile}</small>
      </button>
      <div className="week-strip wide">
        {weekdays.map((name, index) => {
          const day = shiftDay(monday(today), index);
          const status = done(habit, day) ? "Done" : due(habit, day) ? "Scheduled" : "Off";
          return (
            <button
              type="button"
              key={name}
              aria-label={`${name}, ${format(day)}, ${habit.name}, ${status}`}
              title={`${format(day)} · ${status}`}
              className={done(habit, day) ? "complete" : day === today ? "today" : ""}
              disabled={day > today || !scheduleAt(habit, day)}
              onClick={() => change(habit, day, done(habit, day) ? "remove" : "add")}
            >
              {name[0]}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        aria-label={`${label} ${habit.name}`}
        aria-pressed={completed}
        className="mark"
        onClick={() => change(habit, today, completed ? "remove" : "add")}
      >
        <span className="wide">
          {completed ? "Done" : schedule.perDay > 1 ? daily : "Mark Done"}
        </span>
        {completed && (
          <span className="phone">
            <Icon name="check" />
          </span>
        )}
      </button>
    </div>
  );
}

function rate(habits: Habit[], end: string) {
  let total = 0;
  let successes = 0;
  for (const habit of habits) {
    const range = period(habit, shiftDay(end, -29), end);
    total += range.expected;
    successes += range.complete;
  }
  return total ? Math.round((successes * 100) / total) : null;
}
function Stats({ habits, today, dueToday }: { habits: Habit[]; today: string; dueToday: Habit[] }) {
  const countDone = dueToday.filter((habit) => done(habit, today)).length;
  const week = weekProgress(habits, today);
  const left = (7 - weekday(today)) % 7;
  let longest = { days: 0, label: "0 Days", name: "No Active Streak" };
  let best = { days: 0, label: "0 Days" };
  for (const habit of habits) {
    const { current, best: record, unit, daysPerUnit } = run(habit, today);
    if (current * daysPerUnit > longest.days) {
      longest = { days: current * daysPerUnit, label: quantity(current, unit), name: habit.name };
    }
    if (record * daysPerUnit > best.days) {
      best = { days: record * daysPerUnit, label: quantity(record, unit) };
    }
  }
  const recent = rate(habits, today);
  const previous = rate(habits, shiftDay(today, -30));
  const difference = recent !== null && previous !== null ? recent - previous : null;
  return (
    <section className="stats" aria-label="Progress">
      <div className="card stat progress-stat">
        <div>
          <span className="wide">Done Today</span>
          <strong>
            {countDone}{" "}
            <small>
              Of {dueToday.length}
              <span className="phone"> Done</span>
            </small>
          </strong>
          <progress aria-label="Done Today" value={countDone} max={dueToday.length || 1} />
        </div>
        <div className="phone">
          <span>Best Streak</span>
          <strong>{best.label}</strong>
        </div>
      </div>
      <div className="card stat wide">
        <span>This Week</span>
        <strong>
          {week.complete} <small>Of {week.expected} Scheduled</small>
        </strong>
        <span>{quantity(left, "Day")} Left</span>
      </div>
      <div className="card stat wide">
        <span>30-Day Success</span>
        <strong>{percentage(recent)}</strong>
        <span>
          {difference === null
            ? "Scheduled Days"
            : difference === 0
              ? "Same As Prior 30 Days"
              : `${difference > 0 ? "Up" : "Down"} ${Math.abs(difference)} Points`}
        </span>
      </div>
      <div className="card stat wide">
        <span>Longest Active Streak</span>
        <strong>{longest.label}</strong>
        <span>{longest.name}</span>
      </div>
    </section>
  );
}

export function Dashboard({
  habits,
  today,
  open,
  change,
  options,
  group,
  setGroup,
  create,
  calendar,
}: ListProps & {
  change: Change;
  options: Preferences;
  create: () => void;
  calendar: (date: string) => void;
}) {
  const dueToday = habits.filter((habit) => due(habit, today));
  const later = habits
    .filter((habit) => !due(habit, today))
    .map((habit) => ({ habit, next: nextDue(habit, today) }))
    .sort((a, b) => (a.next ?? "").localeCompare(b.next ?? ""));
  const start = monday(today);
  return (
    <>
      {options.showStats && <Stats habits={habits} today={today} dueToday={dueToday} />}
      <div className="dashboard">
        <div className="stack">
          <section className="card due-list" aria-label="Due Today">
            <div className="between wide">
              <h2>Due Today</h2>
              <span>
                Mon {Number(start.slice(8))} To Sun {Number(shiftDay(start, 6).slice(8))}
              </span>
            </div>
            {dueToday.map((habit) => (
              <DueRow key={habit.id} habit={habit} today={today} open={open} change={change} />
            ))}
            {!dueToday.length && (
              <div className="empty">
                {habits.length ? (
                  "Nothing Due Today"
                ) : (
                  <>
                    <h3>No Habits Yet</h3>
                    <button type="button" className="text-link" onClick={create}>
                      Create Your First Habit
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
          {!!later.length && (
            <section className="phone">
              <h2 className="group-label">Not Due Today</h2>
              <div className="card list-items">
                {later.map(({ habit, next }) => (
                  <button
                    type="button"
                    className="pair plain"
                    key={habit.id}
                    onClick={() => open(habit)}
                  >
                    <strong>{habit.name}</strong>
                    <span>
                      {next &&
                        (next <= shiftDay(today, 6)
                          ? format(next, { weekday: "long" })
                          : format(next))}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {options.showActivity && (
            <section className="card wide">
              <div className="between">
                <h2>{options.weeks === 26 ? "Last 26 Weeks" : "Last 365 Days"}</h2>
                <span>Select A Day To Edit</span>
              </div>
              <Activity
                overview
                habits={habits}
                today={today}
                start={options.weeks === 26 ? shiftDay(start, -175) : shiftDay(today, -364)}
                selected={today}
                choose={calendar}
              />
            </section>
          )}
        </div>
        <AllHabits habits={habits} today={today} group={group} setGroup={setGroup} open={open} />
      </div>
    </>
  );
}
