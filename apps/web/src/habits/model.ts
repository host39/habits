import * as rules from "@habits/wasm";

export function secureId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type Cadence = "daily" | "alternate" | "days" | "weekly" | "custom";
export type Group = "Health" | "Mind" | "Home";
export type Schedule = {
  starts: string;
  cadence: Cadence;
  days: number[];
  target: number;
  perDay: number;
  interval?: number;
  rule: string;
};
export type Completion = { id: string; day: string; recordedAt: string };
export type Link = { app: "taskies" | "milestones" | "habits"; server: string; id: string };
export type Habit = {
  id: string;
  name: string;
  group: Group;
  schedules: Schedule[];
  completions: Completion[];
  archived: boolean;
  reminder?: string;
  links?: Link[];
};

const dayMs = 86_400_000;
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekOrder = [1, 2, 3, 4, 5, 6, 0];

export function dateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function shiftDay(day: string, amount: number): string {
  return new Date(Date.parse(day) + amount * dayMs).toISOString().slice(0, 10);
}
export function weekday(day: string): number {
  return new Date(day).getUTCDay();
}
export function monday(day: string): string {
  return shiftDay(day, -((weekday(day) + 6) % 7));
}

// The rules live in `packages/domain`, which the server uses too. Every edit makes a new habit,
// so its tracker can stay for as long as the habit does.
const trackers = new WeakMap<Habit, rules.Tracker>();
function tracker(habit: Habit): rules.Tracker {
  let known = trackers.get(habit);
  if (!known) {
    const { archived, schedules, completions } = habit;
    const days = completions.map((event) => event.day);
    known = new rules.Tracker(JSON.stringify({ archived, schedules, days }));
    trackers.set(habit, known);
  }
  return known;
}

export function recurrence(schedule: Omit<Schedule, "rule">): string {
  return rules.recurrence(JSON.stringify(schedule));
}

export function scheduleAt(habit: Habit, day: string): Schedule | undefined {
  const index = tracker(habit).scheduleIndex(day);
  return index === undefined ? undefined : habit.schedules[index];
}

export const scheduled = (habit: Habit, day: string) => tracker(habit).scheduled(day);
export const count = (habit: Habit, day: string) => tracker(habit).count(day);
export const done = (habit: Habit, day: string) => tracker(habit).done(day);

export function description(habit: Habit, day?: string): string {
  const schedule = day === undefined ? habit.schedules.at(-1) : scheduleAt(habit, day);
  if (!schedule) return "No Schedule";
  switch (schedule.cadence) {
    case "daily":
      return "Daily";
    case "alternate":
      return "Every Other Day";
    case "weekly":
      return schedule.target === 1 ? "Once Per Week" : `${schedule.target} Times Per Week`;
    case "custom":
      return schedule.interval === 1 ? "Daily" : `Every ${schedule.interval} Days`;
    case "days": {
      const days = weekOrder.filter((day) => schedule.days.includes(day));
      return days
        .map((day) => weekdays[day])
        .join(", ")
        .replace(/, (?=\w+$)/, " And ");
    }
  }
}

/** Whether the day counts towards success: a due day, or the slot of a weekly goal. */
export const slot = (habit: Habit, day: string) => tracker(habit).slot(day);
export const weeklyCount = (habit: Habit, day: string) => tracker(habit).weeklyCount(day);
export const due = (habit: Habit, day: string) => tracker(habit).due(day);
export const nextDue = (habit: Habit, today: string) => tracker(habit).nextDue(today) ?? null;

export function streaks(habit: Habit, today: string) {
  const [current, best] = tracker(habit).streaks(today);
  return { current, best };
}
/** A running streak that ends with this day unless the habit is done. */
export const atRisk = (habit: Habit, today: string) => tracker(habit).atRisk(today);

export function record(habit: Habit, day: string, today: string): Habit {
  if (!tracker(habit).open(day, today)) return habit;
  return {
    ...habit,
    completions: [
      ...habit.completions,
      { id: secureId(), day, recordedAt: new Date().toISOString() },
    ],
  };
}
export function undo(habit: Habit, day: string, today: string): Habit {
  if (habit.archived || day > today) return habit;
  const index =
    habit.completions.length -
    1 -
    [...habit.completions].reverse().findIndex((event) => event.day === day);
  return index >= habit.completions.length
    ? habit
    : { ...habit, completions: habit.completions.filter((_event, current) => current !== index) };
}

/** Remove one recorded event, whichever day it counts for. */
export function forget(habit: Habit, id: string): Habit {
  if (habit.archived) return habit;
  return { ...habit, completions: habit.completions.filter((event) => event.id !== id) };
}
/** Fill the day's target, or undo just enough events to open it again. */
export function toggle(habit: Habit, day: string, today: string): Habit {
  const finished = done(habit, day);
  const change = finished ? undo : record;
  let next = habit;
  while (done(next, day) === finished) {
    const step = change(next, day, today);
    if (step === next) break;
    next = step;
  }
  return next;
}

export type DayState =
  | "blank"
  | "off"
  | "missed"
  | "partial"
  | "done"
  | "due"
  | "due-partial"
  | "done-today"
  | "upcoming";
/** How one day looks in the tracker. A weekly goal has no due day, so its open days are off. */
export const dayState = (habit: Habit, day: string, today: string) =>
  tracker(habit).dayState(day, today) as DayState;

function totals([completions, expected, complete, success]: Int32Array) {
  return { completions, expected, complete, success: success < 0 ? null : success };
}
/** Totals up to today. Today counts once it is done, because an open day is not a miss yet. */
export const settled = (habit: Habit, start: string, today: string) =>
  totals(tracker(habit).settled(start, today));
export const period = (habit: Habit, start: string, end: string) =>
  totals(tracker(habit).period(start, end));
/** Completions by weekday, from Monday. */
export const frequencies = (habit: Habit) => Array.from(tracker(habit).frequencies());
