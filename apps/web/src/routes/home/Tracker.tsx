import { done, type Habit, record, scheduleAt, settled, shiftDay, toggle } from "@web/habits/model";
import {
  type Change,
  cadence,
  format,
  groups,
  monthDay,
  nextLabel,
  percentage,
  quantity,
  run,
} from "@web/routes/home/display";
import { DayLetter, HabitSquare, Legend, Weeks } from "@web/routes/home/Square";

type RowProps = {
  habit: Habit;
  today: string;
  start: string;
  weeks: number;
  phone: boolean;
  open: (habit: Habit) => void;
  change: Change;
  correct: (day: string, habits: Habit[]) => void;
};

function Row({ habit, today, start, weeks, phone, open, change, correct }: RowProps) {
  const stats = run(habit, today);
  const next = nextLabel(habit, today);
  function select(day: string) {
    if (day < today) return correct(day, [habit]);
    // One press on a count habit adds one. A full count opens again.
    const counts = (scheduleAt(habit, day)?.perDay ?? 1) > 1 && !done(habit, day);
    change(habit, counts ? record(habit, day, today) : toggle(habit, day, today));
  }
  const end = shiftDay(start, weeks * 7 - 1);
  // Earlier weeks leave today out, so their last day takes the row's tab stop.
  const stop = end < today ? end : today;
  const range = `${habit.name}, ${monthDay(start)} To ${monthDay(end)}`;
  return (
    <div className="tracker-row">
      <button type="button" className="habit-name" onClick={() => open(habit)}>
        <strong>{habit.name}</strong>
        <small>{cadence(habit)}</small>
      </button>
      <fieldset aria-label={range}>
        <Weeks
          start={start}
          weeks={weeks}
          cell={(day) => (
            <HabitSquare
              habit={habit}
              day={day}
              today={today}
              select={select}
              focusable={day === stop}
            />
          )}
        />
      </fieldset>
      <span className="mono">{quantity(stats.current, stats.unit)}</span>
      {!phone && (
        <>
          <span className="mono extra">
            {percentage(settled(habit, shiftDay(today, -29), today).success)}
          </span>
          <span className={`extra ${next === "Today" ? "today-text" : ""}`}>{next}</span>
        </>
      )}
    </div>
  );
}

export function Tracker(props: Omit<RowProps, "habit"> & { habits: Habit[]; empty: string }) {
  const { habits, today, start, weeks, phone, empty } = props;
  return (
    <section className="tracker" aria-label="Tracker">
      <div className="tracker-head">
        {!phone && <span>Habit</span>}
        <Weeks
          start={start}
          weeks={weeks}
          cell={(day) => <DayLetter day={day} today={today} />}
          heading={
            phone
              ? undefined
              : (day) => (
                  <time dateTime={day}>{format(day, { month: "short", day: "numeric" })}</time>
                )
          }
        />
        {!phone && (
          <>
            <span>Streak</span>
            <span className="extra">30 Day</span>
            <span className="extra">Next</span>
          </>
        )}
      </div>
      {groups.map((group) => {
        const items = habits.filter((habit) => habit.group === group);
        return (
          !!items.length && (
            <div key={group}>
              <div className="group-head">
                <h2>{group}</h2>
                <span>{quantity(items.length, "Habit")}</span>
              </div>
              {items.map((habit) => (
                <Row key={habit.id} {...props} habit={habit} />
              ))}
            </div>
          )
        );
      })}
      {habits.length ? <Legend /> : <p className="empty">{empty}</p>}
    </section>
  );
}
