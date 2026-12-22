import {
  count,
  done,
  frequencies,
  type Habit,
  monday,
  nextDue,
  period,
  recurrence,
  scheduleAt,
  shiftDay,
  success,
} from "@web/habits/model";
import { Activity, Correction } from "@web/routes/home/Activity";
import {
  type Change,
  cadence,
  format,
  linkedApps,
  linkedServer,
  percentage,
  quantity,
  run,
  shortDate,
  weekdays,
  weekProgress,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { useState } from "react";

function Frequency({ habit, today }: { habit: Habit; today: string }) {
  const [daily, setDaily] = useState(false);
  const end = new Date(today);
  const days = frequencies(habit);
  const bars = daily
    ? weekdays.map((label, index) => ({ label, value: days[index] }))
    : Array.from({ length: 12 }, (_, i) => {
        const date = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11 + i, 1))
          .toISOString()
          .slice(0, 10);
        const month = date.slice(0, 7);
        return {
          label: format(date, { month: "short" }),
          value: habit.completions.filter((event) => event.day.startsWith(month)).length,
        };
      });
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <section className="card frequency">
      <div className="between">
        <h2>Completions By {daily ? "Day" : "Month"}</h2>
        <button type="button" className="text-link" onClick={() => setDaily(!daily)}>
          {daily ? "By Month" : "By Day"}
        </button>
      </div>
      <div className="bars">
        {bars.map((bar) => (
          <div key={bar.label}>
            <span>{bar.value}</span>
            <i style={{ height: `${(bar.value / max) * 70}%` }} />
            <span>{bar.label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
function History({
  habit,
  today,
  change,
  phone,
}: {
  habit: Habit;
  today: string;
  change: Change;
  phone: boolean;
}) {
  const [range, setRange] = useState("Year");
  const [date, setDate] = useState("");
  const quarter = 1 + 3 * Math.floor((Number(today.slice(5, 7)) - 1) / 3);
  const starts: Record<string, string> = {
    Week: monday(today),
    Month: `${today.slice(0, 7)}-01`,
    Quarter: `${today.slice(0, 4)}-${String(quarter).padStart(2, "0")}-01`,
    Year: `${today.slice(0, 4)}-01-01`,
  };
  const start = phone ? shiftDay(monday(today), -119) : starts[range];
  const totals = period(habit, start, today);
  const chosen = date >= start && date <= today ? date : "";
  return (
    <section className="card history">
      <div className="between">
        <h2>{phone ? "Last 18 Weeks" : "History"}</h2>
        {phone ? (
          <span>{percentage(totals.success)} Success</span>
        ) : (
          <div className="filters">
            {Object.keys(starts).map((label) => (
              <button
                type="button"
                key={label}
                aria-pressed={label === range}
                onClick={() => {
                  setRange(label);
                  setDate("");
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <Activity habits={[habit]} today={today} start={start} selected={chosen} choose={setDate} />
      {!phone && (
        <div className="between history-caption">
          <span>{format(start)}</span>
          <div className="legend">
            <span>
              <i className="complete" />
              Done
            </span>
            <span>
              <i className="today" />
              Today
            </span>
          </div>
          <span>{format(today)}</span>
        </div>
      )}
      {chosen && (
        <div className="edit-day">
          <strong>{shortDate(chosen)}</strong>
          <Correction habit={habit} day={chosen} change={change} />
        </div>
      )}
      {!phone && (
        <p className="history-totals">
          This {range} · {quantity(totals.completions, "Completion")} · {percentage(totals.success)}{" "}
          Success
        </p>
      )}
      {phone && (
        <details>
          <summary>Completion Totals</summary>
          {Object.entries(starts).map(([label, first]) => {
            const result = period(habit, first, today);
            return (
              <div className="pair" key={label}>
                <strong>{label}</strong>
                <span>
                  {quantity(result.completions, "Completion")} · {percentage(result.success)}
                </span>
              </div>
            );
          })}
        </details>
      )}
    </section>
  );
}

function MarkToday({ habit, today, change }: { habit: Habit; today: string; change: Change }) {
  const schedule = habit.schedules[habit.schedules.length - 1];
  const complete = done(habit, today);
  return (
    !habit.archived && (
      <button
        type="button"
        className="primary today-button"
        disabled={!scheduleAt(habit, today)}
        onClick={() => change(habit, today, complete ? "remove" : "add")}
      >
        {complete ? "Undo Today" : "Mark Done Today"}
        {schedule.perDay > 1 ? ` · ${count(habit, today)} Of ${schedule.perDay}` : ""}
      </button>
    )
  );
}
type DetailProps = {
  habit: Habit;
  today: string;
  active: Habit[];
  phone: boolean;
  edit: () => void;
  archive: () => void;
  back: () => void;
  all: () => void;
  open: (habit: Habit) => void;
  change: Change;
};
export function Detail({
  habit,
  today,
  active,
  phone,
  edit,
  archive,
  back,
  all,
  open,
  change,
}: DetailProps) {
  const stats = run(habit, today);
  const week = weekProgress([habit], today);
  const next = nextDue(habit, today);
  const schedule = habit.schedules[habit.schedules.length - 1];
  const recent = habit.completions
    .slice()
    .reverse()
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, phone ? 3 : 4);
  const mark = <MarkToday habit={habit} today={today} change={change} />;
  const archiveButton = (
    <button type="button" onClick={archive}>
      {habit.archived ? "Restore" : "Archive"}
    </button>
  );
  const editButton = !habit.archived && (
    <button type="button" onClick={edit}>
      Edit
    </button>
  );
  return (
    <>
      {phone && (
        <div className="between detail-nav">
          <button type="button" aria-label="Back" onClick={back}>
            <Icon name="back" />
          </button>
          {habit.archived ? archiveButton : editButton}
        </div>
      )}
      <header className="page-head">
        <div>
          <p className="wide">
            <button type="button" className="text-link" onClick={back}>
              {habit.archived ? "Archived" : "Home"}
            </button>{" "}
            / {habit.group}
          </p>
          <h1>{habit.name}</h1>
          <div className="chips">
            <span>{cadence(habit)}</span>
            <span className="phone">{habit.group}</span>
            <code className="wide">
              {recurrence(schedule)}
              {schedule.cadence === "weekly" && `, Target ${schedule.target}`}
            </code>
            <span className="wide">Since {format(habit.schedules[0].starts)}</span>
          </div>
        </div>
        {!phone && (
          <div className="actions">
            {archiveButton}
            {editButton}
            {mark}
          </div>
        )}
      </header>
      <section className="stats detail-stats" aria-label="Habit Statistics">
        <div className="card stat">
          <span>This Week</span>
          <strong>
            {week.complete} <small>Of {week.expected}</small>
          </strong>
        </div>
        <div className="card stat">
          <span>Current Streak</span>
          <strong>{quantity(stats.current, stats.unit)}</strong>
        </div>
        <div className="card stat">
          <span>Best Streak</span>
          <strong>{quantity(stats.best, stats.unit)}</strong>
        </div>
        <div className="card stat">
          <span>Total</span>
          <strong>{habit.completions.length}</strong>
        </div>
        <div className="card stat wide">
          <span>Success</span>
          <strong>{percentage(success(habit, today))}</strong>
        </div>
      </section>
      <div className="details-layout">
        <div className="stack">
          <History habit={habit} today={today} change={change} phone={phone} />
          <div className="charts">
            <Frequency habit={habit} today={today} />
            <section className="card recent" aria-label="Recent Completions">
              <h2 className="wide">Recent Completions</h2>
              <div className="pair wide">
                <span>Date</span>
                <span>Recorded At</span>
              </div>
              {recent.map((item) => (
                <div className="pair" key={item.id}>
                  <strong>{shortDate(item.day)}</strong>
                  <time
                    dateTime={item.recordedAt}
                    title={new Date(item.recordedAt).toLocaleString()}
                  >
                    {new Date(item.recordedAt).toLocaleTimeString("en", {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
              ))}
              {!recent.length && <p className="empty">No Completions Yet</p>}
            </section>
          </div>
          {phone && mark}
        </div>
        <div className="stack">
          <section className="card wide">
            <h2>Linked Apps</h2>
            {linkedApps.map(([app, name]) => {
              const server = linkedServer(habit, app);
              return (
                <div className="pair linked-app" key={app}>
                  <strong>{name}</strong>
                  <span title={server ?? undefined}>{server ?? "Not Connected"}</span>
                </div>
              );
            })}
          </section>
          <section className="card reminders">
            <h2 className="wide">Reminders</h2>
            {next && (
              <div className="pair">
                <strong>Next Due</strong>
                <span>{next === today ? "Today" : shortDate(next)}</span>
              </div>
            )}
            <div className="pair">
              <strong>Reminder</strong>
              <span>{habit.reminder || "Off"}</span>
            </div>
            {phone && !habit.archived && archiveButton}
          </section>
          <section className="card wide">
            <div className="between">
              <h2>All Habits</h2>
              <button type="button" className="text-link" onClick={all}>
                View All
              </button>
            </div>
            {active.map((item) => (
              <button
                key={item.id}
                type="button"
                className="jump plain"
                aria-current={habit.id === item.id ? "page" : undefined}
                onClick={() => open(item)}
              >
                <strong>{item.name}</strong>
                {percentage(success(item, today))}
              </button>
            ))}
          </section>
        </div>
      </div>
    </>
  );
}
