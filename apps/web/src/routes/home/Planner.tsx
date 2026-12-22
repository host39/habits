import {
  count,
  dayState,
  done,
  type Habit,
  scheduleAt,
  shiftDay,
  slot,
  weekday,
} from "@web/habits/model";
import {
  format,
  fullDay,
  monthDay,
  shortDay,
  stateLabel,
  weekStart,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { dayLetter, HabitSquare, Legend, type Shade, Square } from "@web/routes/home/Square";
import { type ReactNode, useMemo } from "react";

function monthDays(month: string) {
  const days = [];
  for (let day = `${month}-01`; day.startsWith(month); day = shiftDay(day, 1)) days.push(day);
  return days;
}

export type Cell = {
  shade: Shade;
  label: string;
};

/** Calendar months of day squares. Every past day can be selected. */
export function Months({
  label,
  months,
  today,
  sunday,
  phone,
  short = phone,
  total,
  cell,
  selected,
  select,
}: {
  label: string;
  months: string[];
  today: string;
  sunday: boolean;
  phone: boolean;
  short?: boolean;
  total: (month: string) => ReactNode;
  cell: (day: string) => Cell;
  selected?: string;
  select: (day: string) => void;
}) {
  const grid = months.map((month) => ({
    month,
    days: monthDays(month).map((day) => ({ day, ...cell(day) })),
  }));
  const selectable = grid
    .flatMap(({ days }) => days)
    .filter(({ day, shade }) => day <= today && shade !== "blank")
    .map(({ day }) => day);
  const stop = selected && selectable.includes(selected) ? selected : selectable.at(-1);
  return (
    <fieldset className="months" aria-label={label}>
      {grid.map(({ month, days }) => {
        const first = days[0].day;
        const offset = (weekday(first) + (sunday ? 0 : 6)) % 7;
        const week = weekStart(first, sunday);
        return (
          <div key={month} className="month">
            <div className={`month-head ${today.startsWith(month) ? "today-text" : ""}`}>
              <h3>{format(first, { month: short ? "short" : "long" })}</h3>
              <span className="mono">{total(month)}</span>
            </div>
            <div className="month-days">
              {!phone &&
                Array.from({ length: 7 }, (_, index) => {
                  const day = shiftDay(week, index);
                  return (
                    <span key={`letter-${day}`} className="letter" aria-hidden="true">
                      {dayLetter(day)}
                    </span>
                  );
                })}
              {days.map(({ day, shade, label }, index) => (
                <span key={day} style={index ? undefined : { gridColumnStart: offset + 1 }}>
                  <Square
                    day={day}
                    shade={shade}
                    label={`${monthDay(day)}, ${label}`}
                    select={day <= today ? () => select(day) : undefined}
                    focusable={day === stop}
                    pressed={selected ? day === selected : undefined}
                  />
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}

export function yearMonths(year: number) {
  return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
}
export function monthTotal(habit: Habit, month: string, today: string) {
  if (month > today.slice(0, 7) || `${month}-31` < habit.schedules[0].starts) return "–";
  return habit.completions.filter((event) => event.day.startsWith(month)).length;
}
export function habitCell(habit: Habit, today: string) {
  return (day: string): Cell => {
    const shade = dayState(habit, day, today);
    return { shade, label: stateLabel(habit, day, shade) };
  };
}

function overview(habits: Habit[], day: string) {
  let expected = 0;
  let complete = 0;
  let extra = 0;
  let started = false;
  for (const habit of habits) {
    started ||= !!scheduleAt(habit, day);
    if (slot(habit, day)) {
      expected++;
      if (done(habit, day)) complete++;
    } else if (count(habit, day)) extra++;
  }
  return { expected, complete, extra, started };
}
function overviewShade(day: ReturnType<typeof overview>, isToday: boolean): Shade {
  const { expected, complete, extra } = day;
  if (expected && complete === expected) return "all";
  if (isToday) return "today";
  if (!expected) return extra ? "some" : "off";
  if (!complete) return "none";
  return complete / expected > 0.5 ? "most" : "some";
}
function overviewCell(habits: Habit[], today: string) {
  return (day: string): Cell => {
    const totals = overview(habits, day);
    return {
      shade: totals.started && day <= today ? overviewShade(totals, day === today) : "blank",
      label: `${totals.complete} Of ${totals.expected} Scheduled Done`,
    };
  };
}

export function YearButtons({
  year,
  first,
  last,
  change,
}: {
  year: number;
  first: number;
  last: number;
  change: (year: number) => void;
}) {
  return (
    <div className="year-buttons">
      <button
        type="button"
        className="square-button"
        aria-label="Previous Year"
        disabled={year <= first}
        onClick={() => change(year - 1)}
      >
        <Icon name="back" />
      </button>
      <span className="mono" aria-live="polite">
        {year}
      </span>
      <button
        type="button"
        className="square-button"
        aria-label="Next Year"
        disabled={year >= last}
        onClick={() => change(year + 1)}
      >
        <Icon name="forward" />
      </button>
    </div>
  );
}

export type Selection = { day?: string; habit?: string; year?: number };

export function YearPlanner({
  habits,
  today,
  sunday,
  phone,
  selection,
  setSelection,
  correct,
}: {
  habits: Habit[];
  today: string;
  sunday: boolean;
  phone: boolean;
  selection: Selection;
  setSelection: (selection: Selection) => void;
  correct: (day: string, habits: Habit[]) => void;
}) {
  const last = Number(today.slice(0, 4));
  const first = Math.min(
    last,
    ...habits.map((item) => Number(item.schedules[0].starts.slice(0, 4)))
  );
  const year = Math.max(first, Math.min(last, selection.year ?? last));
  const habit = habits.find((item) => item.id === selection.habit);
  const day = selection.day ?? today;
  const cell = useMemo(
    () => (habit ? habitCell(habit, today) : overviewCell(habits, today)),
    [habit, habits, today]
  );
  const { complete, expected } = overview(habits, day);
  const { shade, label } = cell(day);
  const phoneTotal = habit ? label : `${complete} Of ${expected} Done`;
  const all = phone ? "All" : "All Habits";
  const present = habits.filter((item) => scheduleAt(item, day));
  return (
    <>
      <header className="page-head compact">
        <h1>{phone ? "Year Planner" : `${year} Year Planner`}</h1>
        <YearButtons
          year={year}
          first={first}
          last={last}
          change={(next) => setSelection({ ...selection, year: next })}
        />
      </header>
      <div className="filters">
        <button
          type="button"
          aria-pressed={!habit}
          onClick={() => setSelection({ ...selection, habit: undefined })}
        >
          {all}
        </button>
        {habits.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={item === habit}
            onClick={() => setSelection({ ...selection, habit: item.id })}
          >
            {item.name}
          </button>
        ))}
      </div>
      <div className="sheet planner">
        <div>
          <Months
            label={`${year}, ${habit?.name ?? "All Habits"}`}
            months={yearMonths(year)}
            today={today}
            sunday={sunday}
            phone={phone}
            total={(month) => (habit ? monthTotal(habit, month, today) : "–")}
            cell={cell}
            selected={day}
            select={(next) => setSelection({ ...selection, day: next })}
          />
          {phone && (
            <button
              type="button"
              className="selected-row"
              onClick={() => correct(day, habit ? [habit] : habits)}
            >
              <i className={`square ${shade}`} />
              <strong>
                {habit
                  ? format(day, { weekday: "short", month: "short", day: "numeric" })
                  : shortDay(day)}
              </strong>
              <span className="mono">{phoneTotal}</span>
              <Icon name="forward" />
            </button>
          )}
          <Legend overview={!habit} phone={phone} />
        </div>
        {!phone && (
          <section className="day-list selected-day" aria-label="Selected Day">
            <p className="mono">Selected Day</p>
            <div className="section-head">
              <h2>{fullDay(day)}</h2>
            </div>
            {present.map((item) => (
              <button
                type="button"
                className="day-row"
                key={item.id}
                aria-label={`Correct ${item.name}`}
                onClick={() => correct(day, [item])}
              >
                <HabitSquare habit={item} day={day} today={today} />
                <strong>{item.name}</strong>
                <span>{stateLabel(item, day, dayState(item, day, today))}</span>
              </button>
            ))}
            {present.length ? (
              <p className="mono day-total">
                {complete} Of {expected} Scheduled Done
              </p>
            ) : (
              <p className="empty">No Habits On This Day</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
