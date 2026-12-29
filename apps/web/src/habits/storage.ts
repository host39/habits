import { validCompletion, validHabit } from "@habits/wasm";
import type { Habit } from "@web/habits/model";

const storageKey = "habits.local";

// Local profiles nest completions. Validate each record in its domain form, leaving
// only collection sizes and uniqueness within the profile to the storage layer.
function isHabit(value: unknown, ids: Set<string>): value is Habit {
  if (!value || typeof value !== "object") return false;
  const { completions, ...habit } = value as Habit;
  if (
    !Array.isArray(completions) ||
    completions.length > 36600 ||
    !validHabit(JSON.stringify(habit)) ||
    ids.has(habit.id)
  )
    return false;
  ids.add(habit.id);
  const events = new Set<string>();
  for (const event of completions) {
    if (
      !event ||
      typeof event !== "object" ||
      "habitId" in event ||
      !validCompletion(JSON.stringify({ ...event, habitId: habit.id })) ||
      events.has(event.id)
    )
      return false;
    events.add(event.id);
  }
  return true;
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
  if (raw === null) return { habits: [], revision: raw };
  return { habits: parseProfile(raw), revision: raw };
}
export function parseProfile(raw: string): Habit[] {
  const value: unknown = JSON.parse(raw);
  if (!isProfile(value)) throw new Error("Invalid habit data");
  return value;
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
