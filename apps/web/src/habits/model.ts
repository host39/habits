export function secureId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export type Cadence = "daily" | "alternate" | "days" | "weekly";
export type Group = "Health" | "Mind" | "Home";
export type Schedule = {
  starts: string;
  cadence: Cadence;
  days: number[];
  target: number;
  perDay: number;
};
export type Completion = { id: string; day: string; recordedAt: string };
export type Habit = {
  id: string;
  name: string;
  group: Group;
  schedules: Schedule[];
  completions: Completion[];
  archived: boolean;
};
const dayMs = 86_400_000;
export function dateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function shiftDay(day: string, amount: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}
export function weekday(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}
export function monday(day: string): string {
  return shiftDay(day, -((weekday(day) + 6) % 7));
}
export function scheduleAt(habit: Habit, day: string): Schedule | undefined {
  return [...habit.schedules].reverse().find((schedule) => schedule.starts <= day);
}
export function scheduled(habit: Habit, day: string): boolean {
  const schedule = scheduleAt(habit, day);
  if (!schedule) return false;
  if (schedule.cadence === "daily" || schedule.cadence === "weekly") return true;
  if (schedule.cadence === "days") return schedule.days.includes(weekday(day));
  return (
    ((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${schedule.starts}T12:00:00Z`)) / dayMs) % 2 ===
    0
  );
}
export function count(habit: Habit, day: string): number {
  return habit.completions.filter((event) => event.day === day).length;
}
export function done(habit: Habit, day: string): boolean {
  const schedule = scheduleAt(habit, day);
  return !!schedule && count(habit, day) >= schedule.perDay;
}
export function description(habit: Habit): string {
  const schedule = habit.schedules.at(-1);
  if (!schedule) return "No Schedule";
  if (schedule.cadence === "daily") return "Daily";
  if (schedule.cadence === "alternate") return "Every Other Day";
  if (schedule.cadence === "weekly") return `${schedule.target} Times Per Week`;
  return schedule.days
    .map((day) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day])
    .join(", ");
}
export function weeklyCount(habit: Habit, day: string): number {
  const start = monday(day);
  let total = 0;
  for (let date = start; date <= day; date = shiftDay(date, 1)) if (done(habit, date)) total++;
  return total;
}
export function due(habit: Habit, day: string): boolean {
  const schedule = scheduleAt(habit, day);
  return (
    !!schedule &&
    scheduled(habit, day) &&
    (schedule.cadence !== "weekly" || weeklyCount(habit, day) < schedule.target || done(habit, day))
  );
}
export function streak(habit: Habit, today: string): number | null {
  const starts = habit.schedules[0]?.starts;
  if (!starts || starts < shiftDay(today, -3659)) return null;
  let result = 0;
  for (
    let day = today, steps = 0;
    day >= starts && steps < 3660;
    day = shiftDay(day, -1), steps++
  ) {
    if (scheduleAt(habit, day)?.cadence === "weekly") return null;
    if (!scheduled(habit, day)) continue;
    if (done(habit, day)) result++;
    else if (day !== today) break;
  }
  return result;
}
export function success(habit: Habit, today: string): number | null {
  const starts = habit.schedules[0]?.starts;
  if (!starts || starts < shiftDay(today, -3659)) return null;
  let expected = 0;
  let complete = 0;
  for (
    let day = today, steps = 0;
    day >= starts && steps < 3660;
    day = shiftDay(day, -1), steps++
  ) {
    if (scheduleAt(habit, day)?.cadence === "weekly") return null;
    if (scheduled(habit, day)) {
      expected++;
      if (done(habit, day)) complete++;
    }
  }
  return expected ? Math.round((complete / expected) * 100) : null;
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

export function period(
  habit: Habit,
  start: string,
  end: string
): { completions: number; success: number | null } {
  const completions = habit.completions.filter(
    (event) => event.day >= start && event.day <= end
  ).length;
  let expected = 0;
  let complete = 0;
  for (let day = start; day <= end; day = shiftDay(day, 1)) {
    if (scheduleAt(habit, day)?.cadence === "weekly") return { completions, success: null };
    if (scheduled(habit, day)) {
      expected++;
      if (done(habit, day)) complete++;
    }
  }
  return { completions, success: expected ? Math.round((100 * complete) / expected) : null };
}
export function frequencies(habit: Habit): number[] {
  const result = Array<number>(7).fill(0);
  for (const event of habit.completions) result[(weekday(event.day) + 6) % 7]++;
  return result;
}
