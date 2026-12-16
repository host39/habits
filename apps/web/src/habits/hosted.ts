import {
  type PushChange,
  type SyncRecord,
  type SyncResponse,
  syncResponseSchema,
} from "@habits/contracts";
import type { Account } from "@web/auth/AccountGate";
import type { Habit } from "@web/habits/model";

type Data = SyncRecord["data"];
type Kind = SyncRecord["kind"];
type Entry = { seq: number; data: Data };

// Keep server revisions and suite links separate from the local profile and editable form.
export function hosted(account: NonNullable<Account>) {
  const records = new Map<string, Entry>();
  let cursor = 0;
  function snapshot() {
    const habits = new Map<string, Habit>();
    for (const { data } of records.values()) {
      if (data && "schedules" in data) habits.set(data.id, { ...data, completions: [] });
    }
    for (const { data } of records.values()) {
      if (data && "habitId" in data) {
        const { habitId, ...event } = data;
        habits.get(habitId)?.completions.push(event);
      }
    }
    return [...habits.values()];
  }

  function store(key: string, seq: number, data: Data) {
    if (data) records.set(key, { seq, data });
    else records.delete(key);
  }

  function apply(result: SyncResponse, push: PushChange[]) {
    const sent = new Map(push.map((change) => [change.kind + change.id, change.data]));
    for (const { kind, id, seq } of result.accepted) {
      const key = kind + id;
      const data = sent.get(key);
      if (data === undefined) throw new Error("Unknown sync response");
      store(key, seq, data);
    }
    for (const change of result.rejected) {
      if (change.reason === "conflict") {
        const key = change.kind + change.id;
        store(key, change.current.seq, change.current.data);
      }
    }
    for (const { kind, id, data, seq } of result.pull) {
      store(kind + id, seq, data);
    }
  }

  async function exchange(changes: PushChange[] = []) {
    let push = changes;
    let rejected = false;
    for (;;) {
      const response = await account.request("/api/v1/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cursor, push }),
      });
      if (!response.ok) throw new Error("Sync failed");
      const result = syncResponseSchema.parse(await response.json());
      apply(result, push);
      rejected ||= result.rejected.length > 0;
      if (result.more && result.cursor <= cursor) throw new Error("Invalid sync cursor");
      cursor = result.cursor;
      if (!result.more) return { habits: snapshot(), rejected };
      push = [];
    }
  }

  function collect(
    habit: Habit,
    old: Habit | undefined,
    change: (kind: Kind, id: string, data: Data) => void
  ) {
    const { completions, ...details } = habit;
    if (old?.completions === completions || !old) {
      const stored = records.get(`habits${habit.id}`)?.data;
      const links = stored && "links" in stored ? stored.links : undefined;
      change("habits", habit.id, { ...details, links });
    }
    const removed = new Set(old?.completions.map((event) => event.id));
    for (const event of completions) {
      if (!removed.delete(event.id))
        change("completions", event.id, { ...event, habitId: habit.id });
    }
    for (const id of removed) change("completions", id, null);
  }

  function delta(previous: Habit[], next: Habit[]) {
    const changes: PushChange[] = [];
    const parents = new Map<string, Habit | undefined>();
    const before = new Map(previous.map((habit) => [habit.id, habit]));
    function change(kind: Kind, id: string, data: Data) {
      const base = records.get(kind + id)?.seq ?? null;
      changes.push({ kind, id, data, base, updatedAt: Date.now() });
    }
    for (const habit of next) {
      const old = before.get(habit.id);
      if (old === habit) continue;
      parents.set(habit.id, old);
      collect(habit, old, change);
    }
    return { parents, changes };
  }

  async function save(previous: Habit[], next: Habit[]) {
    const { parents, changes } = delta(previous, next);
    // Recheck the affected records before applying edits from a long-lived tab.
    const latest = await exchange();
    const current = new Map(latest.habits.map((habit) => [habit.id, habit]));
    for (const [id, original] of parents) {
      if (JSON.stringify(current.get(id)) !== JSON.stringify(original))
        return { ...latest, rejected: true };
    }
    return exchange(changes);
  }
  return { load: exchange, save };
}
