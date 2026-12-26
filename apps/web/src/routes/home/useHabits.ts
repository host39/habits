import type { Account } from "@web/auth/AccountGate";
import type { hosted } from "@web/habits/hosted";
import type { Habit } from "@web/habits/model";
import { createSaveGate } from "@web/habits/save-gate";
import { load, type SaveResult, save, key as storageKey } from "@web/habits/storage";
import { blocksSync, type Status, type Vault } from "@web/habits/vault";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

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

type Hosted = ReturnType<typeof hosted>;
type Result = { habits: Habit[]; unreadable?: number; refused?: number };
const replacedRecordNotice = "Some records used a replaced encryption key and were left out.";
export type Encryption = {
  status: Status;
  slots: Vault["slots"];
  access: Vault["access"];
  reencrypting: boolean;
  /** Does the work and shows its records. Returns what went wrong, or an empty text. */
  run: (work: (store: Hosted, vault: Vault) => Promise<Result>) => Promise<string>;
};

/** Local builds leave accounts and encryption out. */
const modules = import.meta.env.HABITS_SERVER
  ? () => Promise.all([import("@web/habits/hosted"), import("@web/habits/vault")])
  : null;

async function connect(
  account: NonNullable<Account>,
  vault: RefObject<Vault | null>,
  remote: RefObject<Hosted | null>
) {
  if (!modules) throw new Error("This build has no accounts.");
  const [{ hosted }, { vault: open }] = await modules();
  // The vault holds the unlocked key, so a retry keeps it.
  vault.current ??= open(account);
  // Reload everything on a retry so an unconfirmed save shows what the server kept.
  remote.current = hosted(account, vault.current);
  return remote.current.load();
}

export function useHabits(account: Account) {
  const vault = useRef<Vault | null>(null);
  const remote = useRef<Hosted | null>(null);
  useEffect(() => () => vault.current?.close(), []);
  const [encryption, setEncryption] = useState<Omit<Encryption, "run">>({
    status: "loading",
    access: null,
    slots: [],
    reencrypting: false,
  });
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
  function show({ habits, unreadable = 0, refused = 0 }: Result) {
    setState({ habits, revision: null, error: "" });
    if (refused) setNotice(replacedRecordNotice);
    else if (unreadable)
      setNotice("Some encrypted records could not be opened. They are not shown, and were kept.");
    follow();
  }
  /** Shows the account's encryption. A locked device keeps nothing on the screen. */
  function follow() {
    if (!vault.current) return;
    const { status, slots, access, reencrypting } = vault.current;
    setEncryption({ status, slots, access, reencrypting });
    const closed = blocksSync(status);
    if (closed) setState({ habits: [], revision: null, error: "" });
    return closed;
  }
  function fail() {
    if (follow()) return;
    setState({
      habits: [],
      revision: null,
      error: "Unable to load your habits. Check your connection and try again.",
    });
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: the helpers only call state setters.
  useEffect(() => {
    if (!account || !loading) return;
    let cancelled = false;
    async function start(user: NonNullable<Account>) {
      try {
        const result = await connect(user, vault, remote);
        if (!cancelled) show(result);
      } catch {
        if (!cancelled) fail();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void start(account);
    return () => {
      cancelled = true;
    };
  }, [account, loading]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the helpers only call state setters.
  useEffect(() => {
    if (!account || loading || state.error) return;
    let cancelled = false;
    async function refresh() {
      if (document.visibilityState !== "visible") return;
      try {
        const result = await remote.current?.refresh();
        if (cancelled) return;
        if (result) show(result);
        else follow();
      } catch {
        // Keep the last loaded habits. Saving reports connection problems.
        if (!cancelled) follow();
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
      const { rejected, ...result } = await remote.current.save(state.habits, next);
      show(result);
      setNotice(
        result.refused
          ? replacedRecordNotice
          : rejected
            ? "Some changes were not saved. Review the latest data before retrying."
            : ""
      );
      return !rejected;
    } catch {
      if (follow()) return false;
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
  async function secure(work: Parameters<Encryption["run"]>[0]) {
    let problem = "Another change is still being saved. Please try again.";
    await saveGate(async () => {
      if (!remote.current || !vault.current) return false;
      setSaving(true);
      try {
        show(await work(remote.current, vault.current));
        problem = "";
        return true;
      } catch (error) {
        const loaded = await modules?.();
        if (loaded) problem = loaded[1].explain(error);
        follow();
        return false;
      } finally {
        setSaving(false);
      }
    });
    return problem;
  }
  return {
    encryption: { ...encryption, run: secure },
    habits: state.habits,
    error: state.error,
    notice,
    setNotice,
    saving: saving || loading,
    retry: () => setLoading(true),
    update,
  };
}
