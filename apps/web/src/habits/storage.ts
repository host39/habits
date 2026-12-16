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
      typeof completion.recordedAt === "string" &&
      !Number.isNaN(Date.parse(completion.recordedAt))
    );
  });
}
export const key = storageKey;
export type Snapshot = { habits: Habit[]; revision: string | null };
export function load(): Snapshot {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return { habits: [], revision: raw };
  const value: unknown = JSON.parse(raw);
  if (!Array.isArray(value) || value.length > 1000 || !value.every(isHabit))
    throw new Error("Invalid habit data");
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
    if (navigator.locks)
      return await navigator.locks.request(storageKey, { mode: "exclusive" }, () =>
        transaction(habits, expected)
      );
    return await transaction(habits, expected);
  } catch {
    return "error";
  }
}
