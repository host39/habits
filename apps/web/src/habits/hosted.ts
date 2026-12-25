import {
  completionSchema,
  errorResponseSchema,
  habitSchema,
  type PushChange,
  type SyncRecord,
  type SyncResponse,
  syncResponseSchema,
} from "@habits/contracts";
import type { Account } from "@web/auth/AccountGate";
import { type Cached, cache } from "@web/habits/cache";
import { count, done, due, type Habit, scheduleAt } from "@web/habits/model";
import { blocksSync, type Status, type Vault, VaultError } from "@web/habits/vault";

type Raw = SyncRecord["data"];
type Sealed = Extract<Raw, { sealed: string }>;
type Data = Exclude<Raw, Sealed>;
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
};
type Change = Pick<PushChange, "kind" | "id" | "base"> & { data: Data };

/** Completion ids that every client derives from the habit and the day. */
const derived = "occurrence-";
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

async function completionId(
  habit: Habit,
  day: string,
  fallback: string,
  occupied: Set<string>,
  vault: Vault
) {
  const schedule = scheduleAt(habit, day);
  if (!schedule || done(habit, day) || !due(habit, day)) return fallback;
  for (let slot = 1; slot <= schedule.perDay; slot++) {
    const bytes = new TextEncoder().encode(JSON.stringify([habit.id, day, slot]));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const plain = `${derived}${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const id = vault.kid ? await vault.slotId(plain) : plain;
    if (!occupied.has(id)) return id;
  }
  return fallback;
}

/** Another app linking a habit is not an edit that the owner has to review. */
const contents = (habit: Habit | undefined) => JSON.stringify({ ...habit, links: undefined });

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
  /** Whether `records` came from an encrypted account, or null before the first read. */
  let encrypted: boolean | null = null;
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

  function read(kind: Kind, id: string, raw: Raw): Pick<Entry, "data" | "kid" | "failed"> {
    if (!raw || !("sealed" in raw)) return { data: raw, kid: null };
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
      if (data === null) dropErased(kind, id, seq);
    }
    for (const change of result.rejected) {
      if (change.reason === "conflict")
        store(change.kind, change.id, change.current.seq, change.current.data);
    }
    for (const { kind, id, data, seq } of result.pull) store(kind, id, seq, data);
  }

  /** A server-confirmed erasure of a readable completion ID has no tombstone. */
  function dropErased(kind: SyncRecord["kind"], id: string, seq: number) {
    const key = kind + id;
    if (showsDay({ kind, id }) && records.get(key)?.seq === seq) {
      records.delete(key);
      unsaved.delete(key);
    }
  }

  async function post(path: string, push: PushChange[]): Promise<SyncResponse> {
    const response = await account.request(path, {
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
  function send(changes: Change[], path = "/api/v1/sync") {
    return sendGroups(
      changes.map((change) => [change]),
      path
    );
  }

  async function sendGroups(groups: Change[][], path = "/api/v1/sync") {
    const seal = path === "/api/v1/sync" && vault.status === "unlocked";
    const wire = groups.map((group) =>
      group.map(
        ({ data, ...change }): PushChange => ({
          ...change,
          data: seal && data ? vault.seal(change.kind, change.id, data) : data,
          updatedAt: Date.now(),
        })
      )
    );
    let rejected = false;
    for (const batch of batches(wire)) {
      let push = batch;
      for (;;) {
        const result = await post(path, push);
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

  /**
   * Reads the account's key before anything is sent. When encryption was turned on or off, the
   * records start over, because the server keeps no trace of the ids that encryption replaced.
   */
  async function follow() {
    const status = await vault.follow();
    if (blocksSync(status)) throw new Locked(status);
    const now = status === "unlocked";
    if (encrypted === now) {
      // Another device replaced the key before this one had it.
      for (const [key, entry] of records) {
        if (entry.failed) records.set(key, { ...entry, ...read(entry.kind, entry.id, entry.raw) });
      }
      return false;
    }
    const first = encrypted === null;
    reset();
    encrypted = now;
    if (now) await restore();
    else await saved.clear().catch(() => undefined);
    return !first;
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

  /** Moves a completion from its plain id, which reveals its day, to its keyed one. */
  async function hideDay({ kind, id, seq, data }: Entry): Promise<Change[]> {
    const next = await vault.slotId(id);
    const changes: Change[] = [{ kind, id, base: seq, data: null }];
    if (data && !records.has(kind + next))
      changes.unshift({ kind, id: next, base: null, data: { ...data, id: next } });
    return changes;
  }

  const showsDay = ({ kind, id }: Pick<Entry, "kind" | "id">) =>
    vault.kid !== null && kind === "completions" && id.startsWith(derived);

  /** The changes that make every record match the account's encryption. */
  async function repairs(): Promise<Change[][]> {
    const changes: Change[][] = [];
    for (const entry of records.values()) {
      const { kind, id, seq, data, kid, failed } = entry;
      if (failed) continue;
      if (showsDay(entry)) changes.push(await hideDay(entry));
      else if (data && kid !== vault.kid) changes.push([{ kind, id, base: seq, data }]);
    }
    return changes;
  }

  /**
   * Continues what an interrupted change left behind, on whichever device sees it first:
   * plaintext or an old key in an encrypted account, or a sealed record after encryption ended.
   */
  async function repair() {
    for (let round = 0; round < 3; round++) {
      const changes = await repairs();
      if (!changes.length) return;
      await sendGroups(changes);
    }
  }

  async function keep() {
    if (!vault.kid) return;
    const changed: Cached[] = [];
    for (const key of unsaved) {
      const entry = records.get(key);
      if (!entry) continue;
      const { kind, id, seq, raw } = entry;
      // The cache is complete up to its newest record, so wait until all of them are sealed.
      if (raw && !("sealed" in raw)) return;
      changed.push({ kind, id, seq, data: raw });
    }
    unsaved.clear();
    // Without it, the next session downloads everything.
    if (changed.length) await saved.save(changed).catch(() => undefined);
  }

  async function exchange(changes: Change[] = []) {
    const rejected = await send(changes);
    await repair();
    await keep();
    const unreadable = [...records.values()].filter(({ failed }) => failed).length;
    return { habits: snapshot(), rejected, unreadable };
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
      data.id = await completionId(prior, event.day, event.id, occupied, vault);
      change("completions", data.id, data);
      occupied.add(data.id);
      prior = { ...prior, completions: [...prior.completions, data] };
    }
    for (const id of removed) change("completions", id, null);
  }

  async function delta(previous: Habit[], next: Habit[]) {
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
      await collect(habit, old, change);
    }
    return { parents, changes };
  }

  async function save(previous: Habit[], next: Habit[]) {
    if (await follow()) return { ...(await exchange()), rejected: true };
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
      if (contents(current.get(id)) !== contents(original)) return { ...latest, rejected: true };
    }
    return exchange(changes);
  }

  function sealed(): Change[] {
    return [...records.values()]
      .filter(({ data, kid }) => data && kid)
      .map(({ kind, id, seq, data }) => ({ kind, id, base: seq, data }));
  }

  /** Writes everything back in plaintext, and only then deletes the key. */
  async function decrypt() {
    const { unreadable } = await reload();
    if (unreadable)
      throw new VaultError("Some records could not be opened, so encryption stays on.");
    await vault.prepareDisable();
    try {
      let left = sealed();
      for (let round = 0; left.length && round < 3; round++) {
        await send(left, "/api/v1/sync/decrypt");
        left = sealed();
      }
      if (left.length) throw new VaultError("Another device is changing your habits. Try again.");
      await vault.disable();
    } catch (error) {
      // If the vault still exists, repair any records already written back.
      // An uncertain end is followed with the usual consent check.
      try {
        await reload();
      } catch {
        // The next successful sync resumes recovery.
      }
      throw error;
    }
    // Also returns to plaintext what another device sealed in the meantime.
    return reload();
  }

  return {
    load: () => serial(reload),
    /** Returns null when no other device changed anything. */
    refresh: () =>
      serial(async () => {
        const seen = cursor;
        const switched = await follow().catch((error: unknown) => {
          if (error instanceof Locked) {
            reset();
            encrypted = null;
          }
          throw error;
        });
        const result = await exchange();
        return cursor === seen && !switched ? null : result.habits;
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
    /** Turns encryption on, or replaces the key, and encrypts every record again. */
    encrypt: (recovery: string, password: boolean) =>
      serial(async () => {
        const before = vault.kid;
        try {
          await (before ? vault.rotate(recovery, password) : vault.create(recovery, password));
        } catch (error) {
          // The answer can get lost after the server took the new key.
          const result = await reload();
          if (vault.kid === before) throw error;
          return result;
        }
        return reload();
      }),
    decrypt: () => serial(decrypt),
    /** Works on the vault without overlapping a sync, then reads the records again. */
    secure: (work: () => Promise<void>) =>
      serial(async () => {
        await work();
        return reload();
      }),
  };
}
