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

export function recurrence(schedule: Omit<Schedule, "rule">): string {
  if (schedule.cadence === "weekly") return "FREQ=WEEKLY";
  if (schedule.cadence === "days") {
    const days = weekOrder.filter((day) => schedule.days.includes(day));
    return `FREQ=WEEKLY;BYDAY=${days.map((day) => weekdays[day].slice(0, 2).toUpperCase()).join(",")}`;
  }
  const interval = schedule.cadence === "alternate" ? 2 : schedule.interval;
  if (schedule.cadence === "daily" || interval === 1) return "FREQ=DAILY";
  return `FREQ=DAILY;INTERVAL=${interval}`;
}

export function scheduleAt(habit: Habit, day: string): Schedule | undefined {
  let low = 0;
  let high = habit.schedules.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (habit.schedules[middle].starts <= day) low = middle + 1;
    else high = middle;
  }
  return habit.schedules[low - 1];
}

export function scheduled(habit: Habit, day: string): boolean {
  const schedule = scheduleAt(habit, day);
  if (!schedule) return false;
  if (schedule.cadence === "daily" || schedule.cadence === "weekly") return true;
  if (schedule.cadence === "days") return schedule.days.includes(weekday(day));
  const interval = schedule.cadence === "alternate" ? 2 : schedule.interval;
  return !!interval && (Date.parse(day) - Date.parse(schedule.starts)) % (dayMs * interval) === 0;
}

// Every edit replaces the event array. Share one index across the calendar and statistics.
const dailyCounts = new WeakMap<Completion[], Map<string, number>>();
export function count(habit: Habit, day: string): number {
  let totals = dailyCounts.get(habit.completions);
  if (!totals) {
    totals = new Map();
    for (const event of habit.completions) {
      totals.set(event.day, (totals.get(event.day) ?? 0) + 1);
    }
    dailyCounts.set(habit.completions, totals);
  }
  return totals.get(day) ?? 0;
}
export function done(habit: Habit, day: string): boolean {
  const schedule = scheduleAt(habit, day);
  return !!schedule && count(habit, day) >= schedule.perDay;
}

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

// Apply each date's rule in order so a later revision cannot rewrite an earlier slot.
function weeklyGoal(habit: Habit, day: string, through = day) {
  const week = monday(day);
  let start = day;
  while (start > week) {
    const previous = shiftDay(start, -1);
    if (scheduleAt(habit, previous)?.cadence !== "weekly") break;
    start = previous;
  }
  const sunday = shiftDay(week, 6);
  const credits: string[] = [];
  const missing: string[] = [];
  let end = start;
  let fulfilled = false;
  for (let date = start; date <= through && date <= sunday; date = shiftDay(date, 1)) {
    const schedule = scheduleAt(habit, date);
    if (schedule?.cadence !== "weekly") break;
    end = date;
    // A slot expires only when every date left through Sunday is needed.
    const available = 1 + (Date.parse(sunday) - Date.parse(date)) / dayMs;
    const outstanding = Math.min(available, schedule.target - credits.length);
    if (outstanding > 0 && done(habit, date)) credits.push(date);
    else if (outstanding === available) missing.push(date);
    fulfilled = !missing.length && (credits.length >= schedule.target || date === sunday);
  }
  return { end, credits, missing, fulfilled };
}

export function slot(habit: Habit, day: string): boolean {
  if (scheduleAt(habit, day)?.cadence !== "weekly") return scheduled(habit, day);
  const { credits, missing } = weeklyGoal(habit, day);
  return credits.includes(day) || missing.includes(day);
}

export function weeklyCount(habit: Habit, day: string): number {
  if (scheduleAt(habit, day)?.cadence === "weekly") {
    return weeklyGoal(habit, day).credits.length;
  }
  let total = 0;
  for (let date = monday(day); date <= day; date = shiftDay(date, 1)) {
    if (done(habit, date)) total++;
  }
  return total;
}
export function due(habit: Habit, day: string): boolean {
  const schedule = scheduleAt(habit, day);
  if (schedule?.cadence !== "weekly") return scheduled(habit, day);
  const { credits } = weeklyGoal(habit, day);
  return credits.length < schedule.target || credits.includes(day);
}

export function nextDue(habit: Habit, today: string): string | null {
  if (habit.archived || !habit.schedules.length) return null;
  let day = habit.schedules[0].starts > today ? habit.schedules[0].starts : today;
  // The longest supported interval is 365 days. A fulfilled weekly target resets next Monday.
  for (let steps = 0; steps <= 365; steps++, day = shiftDay(day, 1)) {
    if (due(habit, day) && !done(habit, day)) return day;
  }
  return null;
}

export function streaks(habit: Habit, today: string) {
  const weekly = scheduleAt(habit, today)?.cadence === "weekly";
  let current = 0;
  let best = 0;
  if (!habit.completions.length) return { current, best };
  for (let date = habit.schedules[0]?.starts; date && date <= today; date = shiftDay(date, 1)) {
    if ((scheduleAt(habit, date)?.cadence === "weekly") !== weekly) {
      current = 0;
      continue;
    }
    if (!scheduled(habit, date)) continue;
    let fulfilled = done(habit, date);
    if (weekly) {
      const goal = weeklyGoal(habit, date, today);
      date = goal.end;
      fulfilled = goal.fulfilled;
    }
    if (fulfilled) current++;
    else if (date < today) current = 0;
    best = Math.max(best, current);
  }
  return { current, best };
}
/** A running streak that ends with this day unless the habit is done. */
export function atRisk(habit: Habit, today: string): boolean {
  return slot(habit, today) && !done(habit, today) && streaks(habit, today).current > 0;
}

export function record(habit: Habit, day: string, today: string): Habit {
  if (habit.archived || day > today || !scheduleAt(habit, day) || count(habit, day) >= 20)
    return habit;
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
export function dayState(habit: Habit, day: string, today: string): DayState {
  const schedule = scheduleAt(habit, day);
  if (!schedule) return "blank";
  const expected = schedule.cadence !== "weekly" && scheduled(habit, day);
  if (day > today) return expected && !habit.archived ? "upcoming" : "blank";
  if (done(habit, day)) return day === today ? "done-today" : "done";
  if (count(habit, day)) return day === today ? "due-partial" : "partial";
  if (!expected) return "off";
  if (day < today) return "missed";
  return habit.archived ? "off" : "due";
}

/** Totals up to today. Today counts once it is done, because an open day is not a miss yet. */
export function settled(habit: Habit, start: string, today: string) {
  return period(habit, start, done(habit, today) ? today : shiftDay(today, -1));
}

export function period(habit: Habit, start: string, end: string) {
  const inRange = (date: string) => date >= start && date <= end;
  const completions = habit.completions.filter((event) => inRange(event.day)).length;
  let expected = 0;
  let complete = 0;
  const first = habit.schedules[0]?.starts;
  for (let day = first > start ? first : start; day <= end; day = shiftDay(day, 1)) {
    if (scheduleAt(habit, day)?.cadence === "weekly") {
      const goal = weeklyGoal(habit, day, end);
      const credits = goal.credits.filter(inRange).length;
      complete += credits;
      expected += credits + goal.missing.filter(inRange).length;
      day = goal.end;
    } else if (scheduled(habit, day)) {
      expected++;
      if (done(habit, day)) complete++;
    }
  }
  const success = expected ? Math.round((100 * complete) / expected) : null;
  return { completions, expected, complete, success };
}
export function frequencies(habit: Habit): number[] {
  const result = Array<number>(7).fill(0);
  for (const event of habit.completions) result[(weekday(event.day) + 6) % 7]++;
  return result;
}
