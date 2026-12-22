import { type DayState, dayState, type Habit, shiftDay, weekday } from "@web/habits/model";
import { format, monthDay, stateLabel, weekdays } from "@web/routes/home/display";
import type { KeyboardEvent, ReactNode } from "react";

export type Shade = DayState | "some" | "most" | "all" | "none" | "today";

const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
/** Move between the days of one set of squares, so each set is a single tab stop. */
function move(event: KeyboardEvent<HTMLButtonElement>, day: string) {
  if (!Object.hasOwn(steps, event.key)) return;
  event.preventDefault();
  const next = shiftDay(day, steps[event.key]);
  event.currentTarget
    .closest("fieldset")
    ?.querySelector<HTMLButtonElement>(`button[data-date="${next}"]`)
    ?.focus();
}

/** One day. It is a button only when `select` is set, and its label carries what its look says. */
export function Square({
  day,
  shade,
  label,
  select,
  focusable = false,
  pressed,
}: {
  day: string;
  shade: Shade;
  label: string;
  select?: () => void;
  focusable?: boolean;
  pressed?: boolean;
}) {
  if (shade === "blank") return <i className="square blank" />;
  if (!select)
    return (
      <i className={`square ${shade}`} title={label}>
        <span className="sr-only">{label}</span>
      </i>
    );
  return (
    <button
      type="button"
      className={`square ${shade}`}
      data-date={day}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      tabIndex={focusable ? 0 : -1}
      onKeyDown={(event) => move(event, day)}
      onClick={select}
    />
  );
}

export function HabitSquare({
  habit,
  day,
  today,
  select,
  focusable,
}: {
  habit: Habit;
  day: string;
  today: string;
  select?: (day: string) => void;
  focusable?: boolean;
}) {
  const state = dayState(habit, day, today);
  return (
    <Square
      day={day}
      shade={state}
      label={`${monthDay(day)}, ${stateLabel(habit, day, state)}`}
      select={select && day <= today ? () => select(day) : undefined}
      focusable={focusable}
      pressed={day === today ? state === "done-today" : undefined}
    />
  );
}

/** Whole weeks side by side, one cell per day. */
export function Weeks({
  start,
  weeks,
  cell,
  heading,
}: {
  start: string;
  weeks: number;
  cell: (day: string) => ReactNode;
  heading?: (day: string) => ReactNode;
}) {
  return (
    <div className="weeks" data-weeks={weeks}>
      {Array.from({ length: weeks }, (_, week) => {
        const first = shiftDay(start, week * 7);
        return (
          <div className="week" key={first}>
            {heading?.(first)}
            {Array.from({ length: 7 }, (_, index) => {
              const day = shiftDay(first, index);
              return <span key={day}>{cell(day)}</span>;
            })}
          </div>
        );
      })}
    </div>
  );
}

export function dayLetter(day: string) {
  return weekdays[(weekday(day) + 6) % 7][0];
}
export function DayLetter({ day, today }: { day: string; today?: string }) {
  return (
    <abbr className={`letter ${day === today ? "current" : ""}`} title={format(day)}>
      {dayLetter(day)}
    </abbr>
  );
}

const habitLegend = [
  ["done", "Done"],
  ["partial", "Partly Done"],
  ["missed", "Missed"],
  ["off", "Not Scheduled"],
  ["due", "Due Today"],
  ["upcoming", "Coming Up"],
];
const overviewLegend = [
  ["some", "Some"],
  ["most", "Most"],
  ["all", "All"],
  ["none", "None"],
];
export function Legend({
  overview = false,
  phone = false,
}: {
  overview?: boolean;
  phone?: boolean;
}) {
  const items = overview
    ? [
        ...overviewLegend.map(([shade, label]) => [shade, phone ? label : `${label} Done`]),
        ["today", "Today"],
      ]
    : habitLegend;
  return (
    <div className="legend">
      {items.map(([shade, label]) => (
        <span key={shade}>
          <i className={`square ${shade}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
