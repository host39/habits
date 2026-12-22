import {
  atRisk,
  count,
  done,
  type Habit,
  monday,
  record,
  scheduleAt,
  shiftDay,
  toggle,
  weekday,
} from "@web/habits/model";
import {
  type Change,
  cadence,
  format,
  hourName,
  isDue,
  isWeekly,
  quantity,
  run,
  weekly,
  weekStart,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { HabitSquare, Weeks } from "@web/routes/home/Square";
import type { ReactNode } from "react";

export type ListProps = {
  habits: Habit[];
  today: string;
  phone: boolean;
  sunday: boolean;
  open: (habit: Habit) => void;
  change: Change;
};

function upTo(total: number) {
  return Array.from({ length: total }, (_, index) => index + 1);
}
function Tally({ value, target }: { value: number; target: number }) {
  const total = Math.max(value, target);
  return (
    <span className="tally" aria-hidden="true">
      {upTo(Math.ceil(total / 5)).map((group) => {
        const last = group * 5;
        // The fifth mark strikes the other four once it is reached.
        const struck = value >= last;
        const marks = upTo(Math.min(total, struck ? last - 1 : last)).slice(last - 5);
        return (
          <span key={group} className={struck ? "struck" : ""}>
            {marks.map((mark) => (
              <i key={mark} className={mark <= value ? "filled" : ""} />
            ))}
          </span>
        );
      })}
    </span>
  );
}

function AddOne({ habit, today, change }: { habit: Habit; today: string; change: Change }) {
  return (
    <button
      type="button"
      className="square-button"
      aria-label={`Add One ${habit.name}`}
      disabled={count(habit, today) >= 20}
      onClick={() => change(habit, record(habit, today, today))}
    >
      <Icon name="plus" />
    </button>
  );
}

function DueRow({ habit, today, phone, sunday, open, change }: ListProps & { habit: Habit }) {
  const target = scheduleAt(habit, today)?.perDay ?? 1;
  const total = count(habit, today);
  const complete = done(habit, today);
  const progress = `${total} Of ${target}`;
  const action = complete ? "Done, Undo" : target > 1 ? `Mark Done, ${progress}` : "Mark Done";
  return (
    <div className="due-row">
      <button
        type="button"
        className="check"
        aria-label={`${action} ${habit.name}`}
        aria-pressed={complete}
        onClick={() => change(habit, toggle(habit, today, today))}
      >
        {complete && <Icon name="check" />}
      </button>
      <button type="button" className="habit-name" onClick={() => open(habit)}>
        <strong>{habit.name}</strong>
        <small>
          {target > 1 ? (
            <>
              {!phone && <Tally value={total} target={target} />}
              <span className="mono">{progress}</span>
            </>
          ) : (
            cadence(habit)
          )}
        </small>
      </button>
      {phone && (
        <Weeks
          start={weekStart(today, sunday)}
          weeks={1}
          cell={(day) => <HabitSquare habit={habit} day={day} today={today} />}
        />
      )}
      {target > 1 && <AddOne habit={habit} today={today} change={change} />}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="day-list">
      <div className="section-head">
        <h2>{title}</h2>
        {note && <span className="mono">{note}</span>}
      </div>
      {children}
    </section>
  );
}

export function DueToday(props: ListProps & { empty: ReactNode }) {
  const { habits, today, phone, empty } = props;
  const due = habits.filter((habit) => isDue(habit, today));
  const complete = due.filter((habit) => done(habit, today)).length;
  return (
    <Section title="Due Today" note={phone ? undefined : `${complete} Of ${due.length}`}>
      {due.map((habit) => (
        <DueRow key={habit.id} {...props} habit={habit} />
      ))}
      {!due.length && <div className="empty">{empty}</div>}
    </Section>
  );
}

function WeeklyRow({ habit, today, phone, open, change }: ListProps & { habit: Habit }) {
  const { complete, target } = weekly(habit, today);
  const marked = done(habit, today);
  const perDay = scheduleAt(habit, today)?.perDay ?? 1;
  const days = [];
  for (let day = monday(today); day <= today; day = shiftDay(day, 1))
    if (done(habit, day)) days.push(format(day, { weekday: days.length > 1 ? "short" : "long" }));
  return (
    <div className="due-row weekly-row">
      <button type="button" className="habit-name" onClick={() => open(habit)}>
        <strong>{habit.name}</strong>
        <small className={phone ? "mono" : ""}>
          {complete} Of {target} Done
          {!phone && !!days.length && `, ${days.join(", ")}`}
          {perDay > 1 && ` · ${count(habit, today)} Of ${perDay} Today`}
        </small>
      </button>
      <button
        type="button"
        className="weekly-marks"
        aria-label={`${marked ? "Done, Undo" : "Mark Done"} ${habit.name}`}
        aria-pressed={marked}
        onClick={() => change(habit, toggle(habit, today, today))}
      >
        {upTo(target).map((mark) => (
          <i
            key={mark}
            className={`square ${
              mark > complete ? "upcoming" : marked && mark === complete ? "done-today" : "done"
            }`}
          />
        ))}
      </button>
      {perDay > 1 && <AddOne habit={habit} today={today} change={change} />}
    </div>
  );
}

export function AnyDay(props: ListProps) {
  const { habits, today, phone } = props;
  const goals = habits.filter((habit) => isWeekly(habit, today));
  if (!goals.length) return null;
  const left = 1 + ((7 - weekday(today)) % 7);
  return (
    <Section title="Any Day This Week" note={phone ? undefined : `${quantity(left, "Day")} Left`}>
      {goals.map((habit) => (
        <WeeklyRow key={habit.id} {...props} habit={habit} />
      ))}
    </Section>
  );
}

export function AtRisk({ habits, today, open, dayEnd }: ListProps & { dayEnd: number }) {
  const risky = habits.filter((habit) => atRisk(habit, today));
  if (!risky.length) return null;
  return (
    <Section title="At Risk Tonight">
      {risky.map((habit) => {
        const { current, unit } = run(habit, today);
        return (
          <button
            type="button"
            className="habit-name risk-row"
            key={habit.id}
            onClick={() => open(habit)}
          >
            <strong>{habit.name}</strong>
            <small className="warning">
              {current} {unit} Streak Ends At {hourName(dayEnd)}
            </small>
          </button>
        );
      })}
    </Section>
  );
}
