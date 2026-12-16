import type { Habit } from "@web/habits/model";
import { createSaveGate } from "@web/habits/save-gate";
import { load, type SaveResult, save, key as storageKey } from "@web/habits/storage";
import { useEffect, useState } from "react";

function initialHabits() {
  try {
    return { ...load(), error: "" };
  } catch {
    return {
      habits: [] as Habit[],
      revision: null as string | null,
      error: "Your saved data could not be read. Changes are disabled to protect it.",
    };
  }
}

function saveFailure(result: SaveResult): string | undefined {
  const messages: Partial<Record<SaveResult, string>> = {
    unavailable: "This Browser Cannot Safely Coordinate Tabs. Habits Are Read-Only Here.",
    error: "Unable To Save On This Device. Your Changes Were Not Saved.",
  };
  return messages[result];
}

export function useHabits() {
  const [state, setState] = useState(initialHabits);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveGate] = useState(createSaveGate);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== storageKey && event.key !== null) return;
      try {
        setState({ ...load(), error: "" });
        setNotice("Changes From Another Tab Were Loaded.");
      } catch {
        setState((previous) => ({
          ...previous,
          error: "Saved data could not be read. Changes are disabled to protect it.",
        }));
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  async function update(next: Habit[]): Promise<boolean> {
    if (state.error) return false;
    return saveGate(async () => {
      setSaving(true);
      try {
        const result = await save(next, state.revision);
        const failure = saveFailure(result);
        if (failure) {
          setNotice(failure);
          return false;
        }
        try {
          setState({ ...load(), error: "" });
        } catch {
          setState((previous) => ({
            ...previous,
            error: "Saved data could not be read. Changes are disabled to protect it.",
          }));
          return false;
        }
        if (result === "uncertain") {
          setNotice(
            "The Save Could Not Be Confirmed. Latest Data Was Reloaded. Please Check It Before Retrying."
          );
          return false;
        }
        if (result === "conflict") {
          setNotice(
            "Habits Changed In Another Tab. The Latest Data Was Loaded. Please Retry Your Change."
          );
          return false;
        }
        setNotice("");
        return true;
      } finally {
        setSaving(false);
      }
    });
  }
  return { habits: state.habits, error: state.error, notice, setNotice, saving, update };
}
