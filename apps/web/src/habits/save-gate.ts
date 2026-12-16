import type { Habit } from "@web/habits/model";

export function draftConflict(habits: Habit[], original: Habit | null, id: string) {
  const stored = habits.find((habit) => habit.id === id);
  if (!original) return stored ? "saved" : null;
  return JSON.stringify(stored) === JSON.stringify(original) ? null : "changed";
}

/** Prevent overlapping writes initiated by one tab. */
export function createSaveGate() {
  let pending = false;
  return async (save: () => Promise<boolean>): Promise<boolean> => {
    if (pending) return false;
    pending = true;
    try {
      return await save();
    } finally {
      pending = false;
    }
  };
}
