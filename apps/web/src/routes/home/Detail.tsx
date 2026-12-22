import {
  type Completion,
  done,
  forget,
  frequencies,
  type Habit,
  monday,
  nextDue,
  scheduleAt,
  scheduled,
  settled,
  shiftDay,
  toggle,
} from "@web/habits/model";
import { Bars } from "@web/routes/home/Bars";
import {
  type Change,
  cadence,
  format,
  fullDay,
  isDue,
  isWeekly,
  linkedApps,
  linkedServer,
  monthDay,
  nextLabel,
  percentage,
  quantity,
  recordedTime,
  run,
  weekdays,
  weekly,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { habitCell, Months, monthTotal, YearButtons, yearMonths } from "@web/routes/home/Planner";
import { useState } from "react";

type DetailProps = {
  habit: Habit;
  today: string;
  sunday: boolean;
  phone: boolean;
  edit: () => void;
  archive: () => void;
  back: () => void;
  fullYear: () => void;
  change: Change;
  correct: (day: string, habits: Habit[]) => void;
};

function MarkToday({ habit, today, change }: Pick<DetailProps, "habit" | "today" | "change">) {
  const complete = done(habit, today);
  return (
    <button
      type="button"
      className="primary"
      disabled={!scheduleAt(habit, today)}
      onClick={() => change(habit, toggle(habit, today, today))}
    >
      {!complete && <Icon name="check" />}
      {complete ? "Undo Today" : "Mark Done Today"}
    </button>
  );
}

function dueState(habit: Habit, today: string) {
  if (habit.archived) return "Archived";
  if (done(habit, today)) return "Done Today";
  return isDue(habit, today) ? "Due Today" : `Next ${nextLabel(habit, today)}`;
}

function nextFigure(habit: Habit, today: string) {
  if (habit.archived) return ["—", "Archived"];
  if (isWeekly(habit, today)) {
    const { left } = weekly(habit, today);
    return left ? [String(left), "Left This Week"] : ["Monday", "Next Week"];
  }
  const next = nextDue(habit, today);
  if (!next) return ["—", ""];
  if (next !== today) return [nextLabel(habit, today), fullDay(next)];
  let following = shiftDay(today, 1);
  // The longest interval is 365 days.
  for (let step = 0; step < 365 && !scheduled(habit, following); step++)
    following = shiftDay(following, 1);
  return [
    "Today",
    `Then ${format(following, { weekday: "long", month: "short", day: "numeric" })}`,
  ];
}

function Figures({ habit, today }: { habit: Habit; today: string }) {
  const { current, best, unit } = run(habit, today);
  const [next, following] = nextFigure(habit, today);
  const streak = (total: number) =>
    unit === "Week"
      ? quantity(total, "Week").split(" ")[1]
      : `Scheduled ${total === 1 ? "Day" : "Days"}`;
  const figures = [
    ["Current Streak", current, streak(current)],
    ["Best Streak", best, streak(best)],
    [
      "Total Done",
      habit.completions.length.toLocaleString("en"),
      `Since ${monthDay(habit.schedules[0].starts)}`,
    ],
    ["Next Due", next, following],
  ];
  return (
    <section className="stats" aria-label="Habit Statistics">
      {figures.map(([label, value, note]) => (
        <div className="stat" key={label}>
          <span>{label}</span>
          <strong className={value === "Today" ? "today-text" : ""}>{value}</strong>
          <small>{note}</small>
        </div>
      ))}
    </section>
  );
}

function periods(today: string) {
  const year = today.slice(0, 4);
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  return [
    ["This Week", monday(today)],
    [format(today, { month: "long" }), `${today.slice(0, 7)}-01`],
    [`Q${quarter} ${year}`, `${year}-${String(quarter * 3 - 2).padStart(2, "0")}-01`],
    [year, `${year}-01-01`],
  ];
}
function Success({ habit, today }: { habit: Habit; today: string }) {
  return (
    <section aria-label="Success">
      <div className="section-head">
        <h2>Success</h2>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">Done</th>
            <th scope="col">Scheduled</th>
            <th scope="col">Success</th>
          </tr>
        </thead>
        <tbody>
          {periods(today).map(([label, start]) => {
            const { complete, expected, success } = settled(habit, start, today);
            return (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{complete}</td>
                <td>{expected}</td>
                <td>{percentage(success)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function recentEvents(habit: Habit, limit: number): Completion[] {
  return [...habit.completions]
    .reverse()
    .sort((a, b) => b.day.localeCompare(a.day))
    .slice(0, limit);
}
function Recent({
  habit,
  phone,
  change,
  correct,
}: Pick<DetailProps, "habit" | "phone" | "change" | "correct">) {
  const events = recentEvents(habit, phone ? 3 : 6);
  return (
    <section aria-label="Recent Completions" className="recent">
      <div className="section-head">
        <h2>Recent Completions</h2>
      </div>
      {events.map((event) => {
        const day = phone
          ? format(event.day, { weekday: "long", month: "short", day: "numeric" })
          : fullDay(event.day);
        const content = (
          <>
            <i className="square done" />
            <span>{day}</span>
            <time className="mono" dateTime={event.recordedAt}>
              {recordedTime(event.recordedAt)}
            </time>
          </>
        );
        if (phone)
          return (
            <button type="button" key={event.id} onClick={() => correct(event.day, [habit])}>
              {content}
            </button>
          );
        return (
          <div key={event.id}>
            {content}
            {!habit.archived && (
              <button
                type="button"
                aria-label={`Undo ${day}`}
                onClick={() => change(habit, forget(habit, event.id))}
              >
                Undo
              </button>
            )}
          </div>
        );
      })}
      {!events.length && <p className="empty">No Completions Yet</p>}
    </section>
  );
}

function LinkedApps({ habit }: { habit: Habit }) {
  return (
    <section aria-label="Linked Apps">
      <div className="section-head">
        <h2>Linked Apps</h2>
      </div>
      {linkedApps.map(([app, name]) => (
        <div className="linked-app" key={app}>
          <strong>{name}</strong>
          <small>{linkedServer(habit, app) ?? "Not Connected"}</small>
        </div>
      ))}
    </section>
  );
}

function ByWeekday({ habit, year, phone }: { habit: Habit; year: number; phone: boolean }) {
  const completions = habit.completions.filter((event) => event.day.startsWith(`${year}`));
  const totals = frequencies({ ...habit, completions });
  return (
    <section aria-label="By Weekday">
      <div className="chart-head">
        <h2>By Weekday</h2>
      </div>
      <Bars
        bars={weekdays.map((name, index) => ({
          key: name,
          label: phone ? name[0] : name,
          value: totals[index],
        }))}
      />
    </section>
  );
}
function ByMonth({ habit, year, today }: { habit: Habit; year: number; today: string }) {
  const bars = yearMonths(year).map((month) => ({
    key: month,
    label: format(`${month}-01`, { month: "short" }),
    value: habit.completions.filter((event) => event.day.startsWith(month)).length,
    current: today.startsWith(month),
  }));
  return (
    <section aria-label="By Month">
      <div className="chart-head">
        <h2>By Month</h2>
        <span className="mono">
          {bars.reduce((sum, bar) => sum + bar.value, 0).toLocaleString("en")} Total
        </span>
      </div>
      <Bars bars={bars} />
    </section>
  );
}

function recentMonths(today: string) {
  const [year, month] = today.split("-").map(Number);
  return [2, 1, 0].map((back) =>
    new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7)
  );
}

function PhoneDetail(props: DetailProps) {
  const { habit, today, sunday, edit, archive, fullYear, change, correct } = props;
  const { current, best } = run(habit, today);
  const year = today.slice(0, 4);
  const stats = [
    ["Streak", current],
    ["Best", best],
    ["Total", habit.completions.length],
    [year, percentage(settled(habit, `${year}-01-01`, today).success)],
  ];
  return (
    <>
      <header className="detail-head">
        <h1>{habit.name}</h1>
        <p>
          {cadence(habit)} · Since {monthDay(habit.schedules[0].starts)}
        </p>
        <div className="actions">
          {habit.archived ? (
            <button type="button" onClick={archive}>
              Restore
            </button>
          ) : (
            <>
              <MarkToday habit={habit} today={today} change={change} />
              <button type="button" onClick={edit}>
                Edit
              </button>
            </>
          )}
        </div>
      </header>
      <section className="stats" aria-label="Habit Statistics">
        {stats.map(([label, value]) => (
          <div className="stat" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </section>
      <section aria-label="Planner">
        <div className="chart-head plain-head">
          <h2>Planner</h2>
          {!habit.archived && (
            <button type="button" className="text-link" onClick={fullYear}>
              Full Year
            </button>
          )}
        </div>
        <Months
          label={`Last Three Months, ${habit.name}`}
          months={recentMonths(today)}
          today={today}
          sunday={sunday}
          phone
          short={false}
          total={(month) => monthTotal(habit, month, today)}
          cell={habitCell(habit, today)}
          select={(day) => correct(day, [habit])}
        />
      </section>
      <ByWeekday habit={habit} year={Number(year)} phone />
      <Recent habit={habit} phone change={change} correct={correct} />
      {!habit.archived && (
        <button type="button" className="archive" onClick={archive}>
          Archive Habit
        </button>
      )}
    </>
  );
}

export function Detail(props: DetailProps) {
  const { habit, today, sunday, phone, edit, archive, back, change, correct } = props;
  const last = Number(today.slice(0, 4));
  const [year, setYear] = useState(last);
  if (phone) return <PhoneDetail {...props} />;
  const perDay = habit.schedules.at(-1)?.perDay ?? 1;
  const state = dueState(habit, today);
  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <button type="button" className="text-link" onClick={back}>
          {habit.archived ? "Archived" : "Tracker"}
        </button>{" "}
        / {habit.group}
      </nav>
      <header className="page-head detail-head">
        <div>
          <h1>{habit.name}</h1>
          <p>
            <span>{cadence(habit).replace(/, \d+ Per Day$/, "")}</span>
            <span>{perDay} Per Day</span>
            <span>Since {format(habit.schedules[0].starts, { dateStyle: "long" })}</span>
            <span className={state === "Due Today" ? "today-text" : ""}>{state}</span>
          </p>
        </div>
        <div className="actions">
          {!habit.archived && (
            <button type="button" onClick={edit}>
              Edit Habit
            </button>
          )}
          <button type="button" onClick={archive}>
            {habit.archived ? "Restore" : "Archive"}
          </button>
          {!habit.archived && <MarkToday habit={habit} today={today} change={change} />}
        </div>
      </header>
      <div className="sheet detail">
        <div>
          <div className="planner-head">
            <h2>{year} Year Planner</h2>
            <YearButtons
              year={year}
              first={Math.min(last, Number(habit.schedules[0].starts.slice(0, 4)))}
              last={last}
              change={setYear}
            />
          </div>
          <Months
            label={`${year}, ${habit.name}`}
            months={yearMonths(year)}
            today={today}
            sunday={sunday}
            phone={false}
            total={(month) => monthTotal(habit, month, today)}
            cell={habitCell(habit, today)}
            select={(day) => correct(day, [habit])}
          />
          <div className="charts">
            <ByWeekday habit={habit} year={year} phone={false} />
            <ByMonth habit={habit} year={year} today={today} />
          </div>
        </div>
        <div className="detail-side">
          <Figures habit={habit} today={today} />
          <Success habit={habit} today={today} />
          <Recent habit={habit} phone={false} change={change} correct={correct} />
          <LinkedApps habit={habit} />
        </div>
      </div>
    </>
  );
}
