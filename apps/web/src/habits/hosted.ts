import {
  completionSchema,
  errorResponseSchema,
  habitSchema,
  type PushChange,
  type SyncRecord,
  type SyncResponse,
  syncResponseSchema,
  type Completion as WireCompletion,
  type Habit as WireHabit,
} from "@habits/contracts";
import type { Account } from "@web/auth/AccountGate";
import { type Cached, cache } from "@web/habits/cache";
import { count, type Habit } from "@web/habits/model";
import { blocksSync, type Status, type Vault } from "@web/habits/vault";

type Raw = SyncRecord["data"];
type Data = WireHabit | WireCompletion | null;
type Kind = SyncRecord["kind"];
/** `kid` is the key of a sealed record. `failed` marks one that does not open. */
type Entry = {
  kind: Kind;
  id: string;
  seq: number;
  data: Data;
  raw: Raw;
  kid: string | null;
  failed?: boolean;
  refused?: boolean;
};
type Change = Pick<PushChange, "kind" | "id" | "base"> & { data: Data };

const batchRecords = 400;
const batchBytes = 1_500_000;

/** The account needs its owner before anything is sent. */
export class Locked extends Error {
  readonly status: Status;
  constructor(status: Status) {
    super("Unlock your habits first.");
    this.status = status;
  }
}
/** The key changed, or encryption was turned on or off, between reading the vault and sending. */
class KeyChanged extends Error {}

/** Another app linking a habit is not an edit that the owner has to review. */
const contents = (habit: Habit | undefined) => JSON.stringify({ ...habit, links: undefined });

function concurrentCompletion(
  data: Data,
  parents: Map<string, Habit | undefined>,
  latest: Map<string, Habit>
) {
  if (!data || !("habitId" in data)) return false;
  const before = parents.get(data.habitId);
  const after = latest.get(data.habitId);
  return Boolean(before && after && count(before, data.day) !== count(after, data.day));
}

/** Splits changes so that each request stays under the server's limits. */
function* batches(groups: PushChange[][]) {
  let batch: PushChange[] = [];
  let size = 0;
  for (const group of groups) {
    const bytes = group.reduce((sum, change) => sum + JSON.stringify(change).length * 2, 0);
    if (batch.length && (batch.length + group.length > batchRecords || size + bytes > batchBytes)) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(...group);
    size += bytes;
  }
  yield batch;
}

// Keep server revisions and suite links separate from the local profile and editable form.
export function hosted(account: NonNullable<Account>, vault: Vault) {
  const records = new Map<string, Entry>();
  const revisions = new WeakMap<Habit[], number>();
  const saved = cache(account.id);
  /** Records that changed since the last write to the cache. */
  const unsaved = new Set<string>();
  let key: string | null = null;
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

  function read(
    kind: Kind,
    id: string,
    raw: Raw
  ): Pick<Entry, "data" | "kid" | "failed" | "refused"> {
    if (!raw) return { data: null, kid: null };
    if (vault.refuses(raw.kid)) return { data: null, kid: raw.kid, failed: true, refused: true };
    try {
      const value = vault.open(kind, id, raw);
      const data = kind === "habits" ? habitSchema.parse(value) : completionSchema.parse(value);
      if (data.id !== id) throw new Error("Moved record");
      return { data, kid: raw.kid };
    } catch {
      return { data: null, kid: raw.kid, failed: true };
    }
  }

  function store(kind: Kind, id: string, seq: number, raw: Raw) {
    // Sync may coalesce an undo and re-add into one new revision.
    // Order events by revision so undo chooses the same slot on every device.
    const key = kind + id;
    const previous = records.get(key);
    if (previous && previous.seq >= seq) return;
    const entry = { kind, id, seq, raw, ...read(kind, id, raw) };
    if (previous && entry.data && "habitId" in entry.data) records.delete(key);
    records.set(key, entry);
    unsaved.add(key);
  }

  function apply(result: SyncResponse, push: PushChange[]) {
    const sent = new Map(push.map((change) => [change.kind + change.id, change.data]));
    for (const { kind, id, seq } of result.accepted) {
      const data = sent.get(kind + id);
      if (data === undefined) throw new Error("Unknown sync response");
      store(kind, id, seq, data);
    }
    for (const change of result.rejected) {
      if (change.reason === "conflict")
        store(change.kind, change.id, change.current.seq, change.current.data);
    }
    for (const { kind, id, data, seq } of result.pull) store(kind, id, seq, data);
  }

  async function post(push: PushChange[]): Promise<SyncResponse> {
    const response = await account.request("/api/v1/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cursor, push }),
    });
    if (response.ok) return syncResponseSchema.parse(await response.json());
    const error = errorResponseSchema.safeParse(await response.json().catch(() => null));
    if (response.status === 409 && error.data?.code?.startsWith("ENCRYPTION_"))
      throw new KeyChanged();
    throw new Error("Sync failed");
  }

  /** Sends changes and reads everything new. Returns whether the server refused any. */
  async function send(changes: Change[]) {
    const groups = changes.map((change) => [change]);
    const wire = groups.map((group) =>
      group.map(
        ({ data, ...change }): PushChange => ({
          ...change,
          data: data ? vault.seal(change.kind, change.id, data) : null,
          updatedAt: Date.now(),
        })
      )
    );
    let rejected = false;
    for (const batch of batches(wire)) {
      let push = batch;
      for (;;) {
        const result = await post(push);
        apply(result, push);
        rejected ||= result.rejected.length > 0;
        if (result.more && result.cursor <= cursor) throw new Error("Invalid sync cursor");
        cursor = result.cursor;
        if (!result.more) break;
        push = [];
      }
    }
    return rejected;
  }

  function reset() {
    records.clear();
    unsaved.clear();
    cursor = 0;
  }

  /** Follow the account before reads, writes, or use of the cache. */
  async function follow() {
    const status = await vault.follow();
    if (blocksSync(status)) {
      reset();
      key = null;
      if (status === "started_over") await saved.clear().catch(() => undefined);
      throw new Locked(status);
    }
    const next = vault.kid;
    const first = key === null;
    const changed = !first && next !== key;
    key = next;
    if (first && !vault.reencrypting) await restore();
    if (changed) {
      for (const [id, entry] of records) {
        records.set(id, {
          ...entry,
          failed: false,
          refused: false,
          ...read(entry.kind, entry.id, entry.raw),
        });
      }
    }
    return changed;
  }

  /** Reads the records that this device kept, then checks that the server still has the newest. */
  async function restore() {
    const known = await saved.load().catch((): Cached[] => []);
    const newest = known.reduce<Cached | null>(
      (top, record) => (top && top.seq > record.seq ? top : record),
      null
    );
    if (!newest) return;
    for (const { kind, id, seq, data } of known) store(kind, id, seq, data);
    unsaved.clear();
    cursor = newest.seq - 1;
    const key = newest.kind + newest.id;
    records.delete(key);
    await send([]);
    if (records.has(key)) return;
    // The server's data was restored from an older copy, so its versions mean something else now.
    reset();
    await saved.clear().catch(() => undefined);
  }

  /** Resume a key rotation after an interruption. Only records opened by RSAuth are resealed. */
  async function repair() {
    for (let round = 0; round < 3; round++) {
      const changes: Change[] = [];
      for (const { kind, id, seq, data, kid } of records.values()) {
        if (data && kid && kid !== vault.kid && !vault.refuses(kid))
          changes.push({ kind, id, base: seq, data });
      }
      if (!changes.length) return;
      await send(changes);
    }
  }

  async function keep() {
    if (!vault.kid) return;
    const changed: Cached[] = [];
    for (const key of unsaved) {
      const entry = records.get(key);
      if (!entry) continue;
      const { kind, id, seq, raw } = entry;
      changed.push({ kind, id, seq, data: raw });
    }
    unsaved.clear();
    // Without it, the next session downloads everything.
    if (changed.length) await saved.save(changed).catch(() => undefined);
  }

  async function exchange(changes: Change[] = []) {
    // The incremental cursor and sealed cache alone cannot establish that all rows were resealed.
    const full = vault.reencrypting;
    if (full) reset();
    const rejected = await send(changes);
    await repair();
    if (
      full &&
      [...records.values()].every(({ kid }) => !kid || kid === vault.kid || vault.refuses(kid))
    ) {
      vault.finishReencryption();
    }
    if (full) await saved.clear().catch(() => undefined);
    await keep();
    // Another tab can have finished while this tab was waiting for sync or storage.
    for (const entry of records.values()) {
      if (entry.kid && vault.refuses(entry.kid)) {
        entry.data = null;
        entry.failed = true;
        entry.refused = true;
      }
    }
    const unreadable = [...records.values()].filter(({ failed }) => failed).length;
    const refused = [...records.values()].filter((entry) => entry.refused).length;
    return { habits: snapshot(), rejected, unreadable, refused };
  }

  /** Follows the key first, and once more when it changed in between. */
  async function reload() {
    try {
      await follow();
      return await exchange();
    } catch (error) {
      if (!(error instanceof KeyChanged)) throw error;
      await follow();
      return exchange();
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
    const added = completions.filter((event) => !removed.delete(event.id));
    let prior = { ...habit, completions: old?.completions ?? [] };
    for (const event of added) {
      const data = completionSchema.parse({ ...event, habitId: habit.id });
      if (count(prior, event.day) >= 20) throw new Error("Too many completions");
      change("completions", data.id, data);
      prior = { ...prior, completions: [...prior.completions, data] };
    }
    for (const id of removed) change("completions", id, null);
  }

  function delta(previous: Habit[], next: Habit[]) {
    const changes: Change[] = [];
    const parents = new Map<string, Habit | undefined>();
    const before = new Map(previous.map((habit) => [habit.id, habit]));
    function change(kind: Kind, id: string, data: Data) {
      const base = records.get(kind + id)?.seq ?? null;
      changes.push({ kind, id, data, base });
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
    if (await follow()) return { ...(await exchange()), rejected: true };
    const { parents, changes } = delta(previous, next);
    // Recheck the affected records before applying edits from a long-lived tab.
    const latest = await exchange();
    if (latest.unreadable) return { ...latest, rejected: true };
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
    if (changes.some(({ data }) => concurrentCompletion(data, parents, current)))
      return { ...latest, rejected: true };
    for (const [id, original] of parents) {
      if (contents(current.get(id)) !== contents(original)) return { ...latest, rejected: true };
    }
    return exchange(changes);
  }

  return {
    load: () => serial(reload),
    /** Returns null when no other device changed anything. */
    refresh: () =>
      serial(async () => {
        const seen = cursor;
        const switched = await follow();
        const result = await exchange();
        return cursor === seen && !switched && !result.unreadable ? null : result;
      }),
    save: (previous: Habit[], next: Habit[]) =>
      serial(async () => {
        try {
          return await save(previous, next);
        } catch (error) {
          if (!(error instanceof KeyChanged)) throw error;
          return { ...(await reload()), rejected: true };
        }
      }),
    /** Works on the vault without overlapping a sync, then reads the records again. */
    secure: (work: () => Promise<void>) =>
      serial(async () => {
        await work();
        return reload();
      }),
  };
}
