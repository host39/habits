import {
  description,
  type Group,
  type Habit,
  monday,
  period,
  scheduleAt,
  shiftDay,
  streak,
} from "@web/habits/model";

export const groups: Group[] = ["Health", "Mind", "Home"];
export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const formats = new Map<string, Intl.DateTimeFormat>();
export function format(
  day: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }
) {
  const key = JSON.stringify(options);
  let formatter = formats.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en", { timeZone: "UTC", ...options });
    formats.set(key, formatter);
  }
  return formatter.format(new Date(day));
}
export function shortDate(day: string) {
  return format(day, { weekday: "short", month: "short", day: "numeric" });
}
export function percentage(value: number | null) {
  return value === null ? "—" : `${value}%`;
}
export function quantity(total: number, label: string) {
  return `${total} ${label}${total === 1 ? "" : "s"}`;
}
export function cadence(habit: Habit, day?: string) {
  const goal = (day ? scheduleAt(habit, day) : habit.schedules.at(-1))?.perDay ?? 1;
  return description(habit, day) + (goal > 1 ? `, ${goal} Per Day` : "");
}
export function run(habit: Habit, today: string) {
  const weekly = scheduleAt(habit, today)?.cadence === "weekly";
  const value = streak(habit, today);
  return {
    value,
    unit: weekly ? "Week" : "Day",
    short: weekly ? "Wk" : "D",
    length: value * (weekly ? 7 : 1),
  };
}
export function weekProgress(habits: Habit[], today: string) {
  const start = monday(today);
  const end = shiftDay(start, 6);
  let complete = 0;
  let expected = 0;
  for (const habit of habits) {
    const summary = period(habit, start, end);
    complete += summary.complete;
    expected += summary.expected;
  }
  return { complete, expected };
}
export type Change = (habit: Habit, day: string, action: "add" | "remove") => void;
