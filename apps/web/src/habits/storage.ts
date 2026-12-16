import { type Habit, recurrence, type Schedule } from "@web/habits/model";

const storageKey = "habits.local";
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^(?:19\d{2}|20\d{2}|2100)-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}
function isSchedule(value: unknown): value is Schedule {
  if (!value || typeof value !== "object") return false;
  const schedule = value as Schedule;
  return (
    validDate(schedule.starts) &&
    ["daily", "alternate", "days", "weekly", "custom"].includes(schedule.cadence) &&
    integer(schedule.target, 1, 7) &&
    integer(schedule.perDay, 1, 20) &&
    (schedule.cadence !== "custom" || integer(schedule.interval, 1, 365)) &&
    Array.isArray(schedule.days) &&
    schedule.days.length <= 7 &&
    (schedule.cadence !== "days" || schedule.days.length > 0) &&
    new Set(schedule.days).size === schedule.days.length &&
    schedule.days.every((day) => integer(day, 0, 6)) &&
    schedule.rule === recurrence(schedule)
  );
}
function addId(ids: Set<string>, value: unknown): boolean {
  if (typeof value !== "string" || !value.trim() || ids.has(value)) return false;
  ids.add(value);
  return true;
}
function isHabit(value: unknown, ids: Set<string>): value is Habit {
  if (!value || typeof value !== "object") return false;
  const habit = value as Record<string, unknown>;
  if (
    !addId(ids, habit.id) ||
    typeof habit.name !== "string" ||
    habit.name.length > 120 ||
    typeof habit.group !== "string" ||
    !["Health", "Mind", "Home"].includes(habit.group) ||
    (habit.reminder !== undefined &&
      (typeof habit.reminder !== "string" ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(habit.reminder))) ||
    typeof habit.archived !== "boolean" ||
    !Array.isArray(habit.schedules) ||
    !habit.schedules.length ||
    habit.schedules.length > 3660 ||
    !Array.isArray(habit.completions) ||
    habit.completions.length > 36600
  )
    return false;
  let previous = "";
  for (const schedule of habit.schedules) {
    if (!isSchedule(schedule) || schedule.starts <= previous) return false;
    previous = schedule.starts;
  }
  const events = new Set<string>();
  return habit.completions.every((value) => {
    if (!value || typeof value !== "object") return false;
    const completion = value as Record<string, unknown>;
    return (
      addId(events, completion.id) &&
      validDate(completion.day) &&
      typeof completion.recordedAt === "string" &&
      !Number.isNaN(Date.parse(completion.recordedAt))
    );
  });
}
function isProfile(value: unknown): value is Habit[] {
  if (!Array.isArray(value) || value.length > 1000) return false;
  const ids = new Set<string>();
  return value.every((habit) => isHabit(habit, ids));
}
export const key = storageKey;
export type Snapshot = { habits: Habit[]; revision: string | null };
export function load(): Snapshot {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return { habits: [], revision: raw };
  const value: unknown = JSON.parse(raw);
  if (!isProfile(value)) throw new Error("Invalid habit data");
  return { habits: value, revision: raw };
}
export type SaveResult = "saved" | "conflict" | "unavailable" | "error" | "uncertain";
/** IndexedDB read-write transactions serialize all writers, including WebViews without Web Locks. */
function transaction(habits: Habit[], expected: string | null): Promise<SaveResult> {
  return new Promise((resolve) => {
    if (!globalThis.indexedDB) {
      resolve("unavailable");
      return;
    }
    let blocked = false;
    const open = indexedDB.open("habits.coordination", 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore("lock");
    };
    open.onblocked = () => {
      blocked = true;
      resolve("unavailable");
    };
    open.onerror = () => {
      blocked = true;
      resolve("unavailable");
    };
    open.onsuccess = () => {
      const db = open.result;
      if (blocked) {
        db.close();
        return;
      }
      let result: SaveResult = "error";
      let wrote = false;
      try {
        const tx = db.transaction("lock", "readwrite");
        const request = tx.objectStore("lock").get("writer");
        request.onsuccess = () => {
          try {
            if (localStorage.getItem(storageKey) !== expected) result = "conflict";
            else {
              localStorage.setItem(storageKey, JSON.stringify(habits));
              wrote = true;
              result = "saved";
            }
          } catch {
            result = "error";
          }
        };
        tx.oncomplete = () => {
          db.close();
          resolve(result);
        };
        tx.onerror = () => {
          db.close();
          resolve(wrote ? "uncertain" : "error");
        };
        tx.onabort = () => {
          db.close();
          resolve(wrote ? "uncertain" : "error");
        };
      } catch {
        db.close();
        resolve("unavailable");
      }
    };
  });
}
export async function save(habits: Habit[], expected: string | null): Promise<SaveResult> {
  try {
    if (!isProfile(habits)) return "error";
    if (navigator.locks)
      return await navigator.locks.request(storageKey, { mode: "exclusive" }, () =>
        transaction(habits, expected)
      );
    return await transaction(habits, expected);
  } catch {
    return "error";
  }
}
