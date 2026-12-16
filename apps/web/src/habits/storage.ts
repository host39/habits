import type { Habit } from "@web/habits/model";

const storageKey = "habits.local";
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
function isHabit(value: unknown): value is Habit {
  if (!value || typeof value !== "object") return false;
  const habit = value as Record<string, unknown>;
  if (
    typeof habit.id !== "string" ||
    typeof habit.name !== "string" ||
    habit.name.length > 120 ||
    !["Health", "Mind", "Home"].includes(String(habit.group)) ||
    typeof habit.archived !== "boolean" ||
    !Array.isArray(habit.schedules) ||
    !habit.schedules.length ||
    habit.schedules.length > 3660 ||
    !Array.isArray(habit.completions) ||
    habit.completions.length > 36600
  )
    return false;
  let previous = "";
  if (
    !habit.schedules.every((value) => {
      if (!value || typeof value !== "object") return false;
      const schedule = value as Record<string, unknown>;
      if (
        !validDate(schedule.starts) ||
        schedule.starts <= previous ||
        !["daily", "alternate", "days", "weekly"].includes(String(schedule.cadence)) ||
        !Number.isInteger(schedule.target) ||
        Number(schedule.target) < 1 ||
        Number(schedule.target) > 7 ||
        !Number.isInteger(schedule.perDay) ||
        Number(schedule.perDay) < 1 ||
        Number(schedule.perDay) > 20 ||
        !Array.isArray(schedule.days) ||
        !schedule.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
      )
        return false;
      previous = schedule.starts;
      return true;
    })
  )
    return false;
  return habit.completions.every((value) => {
    if (!value || typeof value !== "object") return false;
    const completion = value as Record<string, unknown>;
    return (
      typeof completion.id === "string" &&
      validDate(completion.day) &&
      typeof completion.at === "string" &&
      !Number.isNaN(Date.parse(completion.at))
    );
  });
}
export function load(): Habit[] {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return [];
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || value.length > 1000 || !value.every(isHabit))
    throw new Error("Invalid habit data");
  return value;
}
export function save(habits: Habit[]): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(habits));
    return true;
  } catch {
    return false;
  }
}
