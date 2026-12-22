import type { Account } from "@web/auth/AccountGate";
import type { hosted } from "@web/habits/hosted";
import type { Habit } from "@web/habits/model";
import { createSaveGate } from "@web/habits/save-gate";
import { load, type SaveResult, save, key as storageKey } from "@web/habits/storage";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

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

export function useHabits(account: Account) {
  const remote = useRef<ReturnType<typeof hosted> | null>(null);
  const [state, setState] = useState(() =>
    account ? { habits: [] as Habit[], revision: null, error: "" } : initialHabits()
  );
  const [loading, setLoading] = useState(Boolean(account));
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveGate] = useState(createSaveGate);
  const focus = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (saving) return;
    // Disabling the fieldset can move keyboard focus to the document.
    if (
      document.activeElement === document.body &&
      focus.current instanceof HTMLElement &&
      focus.current.isConnected
    ) {
      focus.current.focus({ preventScroll: true });
    }
    focus.current = null;
  }, [saving]);
  useEffect(() => {
    if (!account || !loading) return;
    let cancelled = false;
    async function start(user: NonNullable<Account>) {
      try {
        const { hosted } = await import("@web/habits/hosted");
        // Reload everything on a retry so an unconfirmed save shows what the server kept.
        const store = hosted(user);
        const { habits } = await store.load();
        if (cancelled) return;
        remote.current = store;
        setState({ habits, revision: null, error: "" });
      } catch {
        if (!cancelled)
          setState({
            habits: [],
            revision: null,
            error: "Unable to load your habits. Check your connection and try again.",
          });
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void start(account);
    return () => {
      cancelled = true;
    };
  }, [account, loading]);
  useEffect(() => {
    if (!account || loading || state.error) return;
    let cancelled = false;
    async function refresh() {
      if (document.visibilityState !== "visible") return;
      try {
        const habits = await remote.current?.refresh();
        if (habits && !cancelled) setState({ habits, revision: null, error: "" });
      } catch {
        // Keep the last loaded habits. Saving reports connection problems.
      }
    }
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [account, loading, state.error]);
  useEffect(() => {
    if (account) return;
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
  }, [account]);
  async function saveRemote(next: Habit[]) {
    if (!remote.current) return false;
    try {
      const { habits, rejected } = await remote.current.save(state.habits, next);
      setState({ habits, revision: null, error: "" });
      setNotice(
        rejected ? "Some changes were not saved. Review the latest data before retrying." : ""
      );
      return !rejected;
    } catch {
      // Never retry an uncertain completion with a new event ID.
      setState((previous) => ({
        ...previous,
        error: "Could not confirm the save. Try again to reload your saved habits.",
      }));
      return false;
    }
  }
  async function saveLocal(next: Habit[]) {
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
  }
  async function update(next: Habit[]): Promise<boolean> {
    if (state.error) return false;
    return saveGate(async () => {
      focus.current = document.activeElement;
      setSaving(true);
      try {
        return await (account ? saveRemote(next) : saveLocal(next));
      } finally {
        setSaving(false);
      }
    });
  }
  return {
    habits: state.habits,
    error: state.error,
    notice,
    setNotice,
    saving: saving || loading,
    retry: () => setLoading(true),
    update,
  };
}
