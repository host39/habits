import {
  completionSchema,
  type PushChange,
  type SyncRecord,
  type SyncResponse,
  syncResponseSchema,
} from "@habits/contracts";
import type { Account } from "@web/auth/AccountGate";
import { count, done, due, type Habit, scheduleAt } from "@web/habits/model";

type Data = SyncRecord["data"];
type Kind = SyncRecord["kind"];
type Entry = { seq: number; data: Data };

async function completionId(habit: Habit, day: string, fallback: string, occupied: Set<string>) {
  const schedule = scheduleAt(habit, day);
  if (!schedule || done(habit, day) || !due(habit, day)) return fallback;
  for (let slot = 1; slot <= schedule.perDay; slot++) {
    const bytes = new TextEncoder().encode(JSON.stringify([habit.id, day, slot]));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const id = `occurrence-${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    if (!occupied.has(id)) return id;
  }
  return fallback;
}

// Keep server revisions and suite links separate from the local profile and editable form.
export function hosted(account: NonNullable<Account>) {
  const records = new Map<string, Entry>();
  const revisions = new WeakMap<Habit[], number>();
  let cursor = 0;
  let queue: Promise<unknown> = Promise.resolve();
  // Each exchange moves the shared cursor, so a refresh and a save must not overlap.
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  }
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
    const result = [...habits.values()];
    revisions.set(result, cursor);
    return result;
  }

  function store(key: string, seq: number, data: Data) {
    // Sync may coalesce an undo and re-add into one new revision.
    // Order events by revision so undo chooses the same slot on every device.
    const previous = records.get(key);
    if (previous && previous.seq >= seq) return;
    if (previous && data && "habitId" in data) records.delete(key);
    records.set(key, { seq, data });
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

  async function collect(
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
    const occupied = new Set(old?.completions.map((event) => event.id));
    const removed = new Set(occupied);
    const added = completions.filter((event) => !removed.delete(event.id));
    let prior = { ...habit, completions: old?.completions ?? [] };
    for (const event of added) {
      const data = completionSchema.parse({ ...event, habitId: habit.id });
      if (count(prior, event.day) >= 20) throw new Error("Too many completions");
      data.id = await completionId(prior, event.day, event.id, occupied);
      change("completions", data.id, data);
      occupied.add(data.id);
      prior = { ...prior, completions: [...prior.completions, data] };
    }
    for (const id of removed) change("completions", id, null);
  }

  async function delta(previous: Habit[], next: Habit[]) {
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
      await collect(habit, old, change);
    }
    return { parents, changes };
  }

  async function save(previous: Habit[], next: Habit[]) {
    const { parents, changes } = await delta(previous, next);
    // Recheck the affected records before applying edits from a long-lived tab.
    const latest = await exchange();
    // A new tombstone is invisible in the snapshot. Only an edit made after that
    // revision was seen may re-create its slot.
    const revision = revisions.get(previous) ?? 0;
    const conflict = changes.some(({ kind, id, data }) => {
      const stored = records.get(kind + id);
      if (!stored) return false;
      return stored.seq > revision || (kind === "completions" && data && stored.data);
    });
    if (conflict) return { ...latest, rejected: true };
    const current = new Map(latest.habits.map((habit) => [habit.id, habit]));
    for (const [id, original] of parents) {
      if (JSON.stringify(current.get(id)) !== JSON.stringify(original))
        return { ...latest, rejected: true };
    }
    return exchange(changes);
  }
  return {
    load: () => serial(() => exchange()),
    /** Returns null when no other device changed anything. */
    refresh: () =>
      serial(async () => {
        const seen = cursor;
        const { habits } = await exchange();
        return cursor === seen ? null : habits;
      }),
    save: (previous: Habit[], next: Habit[]) => serial(() => save(previous, next)),
  };
}
