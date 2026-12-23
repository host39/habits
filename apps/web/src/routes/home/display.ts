import {
  count,
  type DayState,
  description,
  done,
  type Group,
  type Habit,
  monday,
  nextDue,
  period,
  scheduleAt,
  scheduled,
  shiftDay,
  streaks,
  weeklyCount,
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
export function monthDay(day: string) {
  return format(day, { month: "short", day: "numeric" });
}
export function fullDay(day: string) {
  return format(day, { weekday: "long", month: "long", day: "numeric" });
}
/** The month is short, so the date fits a narrow column. */
export function shortDay(day: string) {
  return format(day, { weekday: "long", month: "short", day: "numeric" });
}
export function hourName(hour: number) {
  return hour ? `${hour}:00 AM` : "Midnight";
}
export function recordedTime(recordedAt: string) {
  return new Date(recordedAt).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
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
  return {
    ...streaks(habit, today),
    unit: weekly ? "Week" : "Day",
    daysPerUnit: weekly ? 7 : 1,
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
/** Each app with its name and what a habit without its link shows. Milestones keeps its links on
 * its own side, so Habits cannot tell whether a task there uses a habit. */
export const linkedApps = [
  ["taskies", "Taskies", "Not Connected"],
  ["milestones", "Milestones", "Managed In Milestones"],
] as const;
export type LinkedApp = (typeof linkedApps)[number][0];
/** Name the linked server as text only. A synced address must never become a link target. */
export function linkedServer(habit: Habit | null, app: LinkedApp) {
  const link = habit?.links?.find((item) => item.app === app);
  if (!link) return null;
  return URL.canParse(link.server) ? new URL(link.server).host : link.server;
}
/** The first day a week shows, following the Week Starts On preference. */
export function weekStart(day: string, sunday: boolean) {
  return sunday ? shiftDay(monday(shiftDay(day, 1)), -1) : monday(day);
}
export function isWeekly(habit: Habit, day: string) {
  return scheduleAt(habit, day)?.cadence === "weekly";
}
export function isDue(habit: Habit, day: string) {
  return !isWeekly(habit, day) && scheduled(habit, day);
}
export function weekly(habit: Habit, today: string) {
  const target = scheduleAt(habit, today)?.target ?? 0;
  const complete = weeklyCount(habit, today);
  return { target, complete, left: Math.max(0, target - complete) };
}
export function nextLabel(habit: Habit, today: string) {
  if (isWeekly(habit, today) && !habit.archived) {
    const { left } = weekly(habit, today);
    return left ? `${left} This Week` : "Next Week";
  }
  const next = nextDue(habit, today);
  if (!next) return "—";
  if (next === today) return "Today";
  if (next === shiftDay(today, 1)) return "Tomorrow";
  return next < shiftDay(today, 7) ? format(next, { weekday: "long" }) : monthDay(next);
}
/** Where a habit stands right now, for search results. */
export function status(habit: Habit, today: string) {
  if (habit.archived) return "Archived";
  if (isWeekly(habit, today)) {
    const { complete, target } = weekly(habit, today);
    return `${complete} Of ${target} This Week`;
  }
  if (!isDue(habit, today)) return `Next ${nextLabel(habit, today)}`;
  if (done(habit, today)) return "Done Today";
  const target = scheduleAt(habit, today)?.perDay ?? 1;
  return target > 1 ? `${count(habit, today)} Of ${target} Today` : "Due Today";
}

const states: Record<DayState, string> = {
  blank: "No Schedule",
  off: "Not Scheduled",
  missed: "Missed",
  partial: "Partly Done",
  done: "Done",
  due: "Due Today",
  "due-partial": "Partly Done",
  "done-today": "Done",
  upcoming: "Coming Up",
};
export function stateLabel(habit: Habit, day: string, state: DayState) {
  const target = scheduleAt(habit, day)?.perDay ?? 1;
  const progress = target > 1 && state !== "upcoming" && state !== "off";
  return states[state] + (progress ? `, ${count(habit, day)} Of ${target}` : "");
}

export type Change = (habit: Habit, next: Habit) => void;
