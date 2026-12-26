import assert from "node:assert/strict";
import test from "node:test";
import { syncRequestSchema } from "@habits/contracts";
import { module } from "./support.mjs";

const { generateKeys, keyId, loadVault, openValue, sealValue } = await import("@rsauth/vault");
await loadVault(module("rsauth_vault_wasm"));

const { record, undo, nextDue } = await import("@web/habits/model");
const { hosted } = await import("@web/habits/hosted");
const { recordDomain } = await import("@web/habits/vault");

const day = "2024-02-29";
const first = "first";
const second = "second";
const daily = { starts: day, cadence: "daily", days: [], target: 1, perDay: 2, rule: "FREQ=DAILY" };

async function setup(schedule = daily) {
  const habit = {
    id: "walk",
    name: "Walk",
    group: "Health",
    archived: false,
    schedules: [schedule],
  };
  const keys = generateKeys();
  const kid = keyId(keys);
  const seal = (kind, id, data) =>
    data === null ? null : sealValue(keys, recordDomain, kind, id, data);
  const open = (kind, id, data) => openValue(keys, recordDomain, kind, id, data);
  const pull = [
    { kind: "habits", id: habit.id, data: seal("habits", habit.id, habit), seq: 1, updatedAt: 1 },
  ];
  const sent = [];
  let seq = 1;
  const account = {
    async request(path, { body }) {
      assert.equal(path, "/api/v1/sync");
      const { push } = syncRequestSchema.parse(JSON.parse(body));
      sent.push(...push);
      const accepted = push.map(({ kind, id }) => ({ kind, id, seq: ++seq }));
      return Response.json({
        accepted,
        rejected: [],
        cursor: seq,
        more: false,
        pull: pull.splice(0),
      });
    },
  };
  const store = hosted(account, {
    status: "unlocked",
    kid,
    reencrypting: false,
    refuses: () => false,
    follow: async () => "unlocked",
    seal,
    open,
  });
  function receive(id, data) {
    pull.push({
      kind: "completions",
      id,
      data: seal("completions", id, data),
      seq: ++seq,
      updatedAt: seq,
    });
  }
  function link() {
    const links = [{ app: "taskies", server: "https://tasks.example.org", id: "habits-walk" }];
    pull.push({
      kind: "habits",
      id: habit.id,
      data: seal("habits", habit.id, { ...habit, links }),
      seq: ++seq,
      updatedAt: seq,
    });
    return links;
  }
  const { habits } = await store.load();
  return { store, habits, sent, receive, link, open, account };
}

test("completed events use opaque IDs, replay once and leave voluntary logs independent", async () => {
  const { store, habits, sent, open } = await setup();
  const next = [record(habits[0], day, day)];
  const once = await store.save(habits, next);
  assert.equal(sent[0].base, null);
  assert.deepEqual(open("completions", sent[0].id, sent[0].data), {
    ...next[0].completions[0],
    habitId: "walk",
  });
  assert.equal(nextDue(once.habits[0], day), day);
  const replay = await store.save(habits, next);
  assert.equal(replay.rejected, true);
  assert.deepEqual(replay.habits, once.habits);
  const twice = record(replay.habits[0], day, day);
  const extra = record(twice, day, day);
  const saved = await store.save(replay.habits, [extra]);
  assert.deepEqual(
    sent.map(({ id }) => id),
    extra.completions.map(({ id }) => id)
  );
  assert.equal(nextDue(saved.habits[0], day), "2024-03-01");
});

test("undo keeps surviving slots and deliberate re-add uses the tombstone revision", async () => {
  const { store, habits, sent, receive, open } = await setup();
  const once = await store.save(habits, [record(habits[0], day, day)]);
  const removed = await store.save(once.habits, [undo(once.habits[0], day, day)]);
  const original = sent[0].id;
  assert.equal(sent[1].id, original);
  assert.equal(sent[1].base, 2);
  assert.equal(sent[1].data, null);
  assert.equal(removed.habits[0].completions.length, 0);
  receive(second, { ...open("completions", original, sent[0].data), id: second });
  const loaded = await store.load();
  const next = record(loaded.habits[0], day, day);
  const originalEvent = { ...next.completions[1], id: original };
  const restored = await store.save(loaded.habits, [
    { ...next, completions: [next.completions[0], originalEvent] },
  ]);
  assert.equal(sent[2].base, 3);
  assert.equal(sent[2].id, original);
  assert.deepEqual(
    restored.habits[0].completions.map(({ id }) => id),
    [second, original]
  );
});

test("an unseen undo blocks stale creation even when both snapshots look empty", async () => {
  const { store, habits, sent, receive } = await setup();
  const next = [record(habits[0], day, day)];
  receive(next[0].completions[0].id, null);
  const stale = await store.save(habits, next);
  assert.equal(stale.rejected, true);
  assert.equal((await store.save(habits, next)).rejected, true);
  assert.equal(sent.length, 0);
  await store.save(stale.habits, next);
  assert.equal(sent[0].base, 2);
});

test("off days and days after a weekly quota keep their original IDs", async () => {
  for (const schedule of [
    { ...daily, perDay: 1, cadence: "alternate", rule: "FREQ=DAILY;INTERVAL=2" },
    { ...daily, perDay: 1, cadence: "weekly", rule: "FREQ=WEEKLY" },
  ]) {
    const { store, habits, sent } = await setup(schedule);
    const next = record(record(habits[0], day, day), "2024-03-01", "2024-03-01");
    await store.save(habits, [next]);
    assert.deepEqual(
      sent.map(({ id }) => id),
      next.completions.map(({ id }) => id)
    );
  }
});

test("invalid calendar days and excessive daily counts never reach sync", async () => {
  const { store, habits, sent } = await setup();
  const next = record(habits[0], day, day);
  const event = next.completions[0];
  const tooMany = Array.from({ length: 21 }, (_, index) => ({ ...event, id: String(index) }));
  for (const completions of [[{ ...event, day: "2024-02-30" }], tooMany]) {
    await assert.rejects(store.save(habits, [{ ...next, completions }]));
  }
  assert.equal(sent.length, 0);
});

test("undo chooses a restored slot even if the device missed its tombstone", async () => {
  const { store, receive, sent } = await setup();
  const event = { habitId: "walk", day, recordedAt: "2024-02-29T11:00:00Z" };
  receive(first, { ...event, id: first });
  receive(second, { ...event, id: second });
  await store.load();
  receive(first, { ...event, id: first, recordedAt: "2024-02-29T14:00:00Z" });
  const { habits } = await store.load();
  await store.save(habits, [undo(habits[0], day, day)]);
  assert.equal(sent[0].id, first);
  assert.equal(sent[0].data, null);
});

test("a refresh reports changes from another device once", async () => {
  const { store, receive } = await setup();
  assert.equal(await store.refresh(), null);
  receive(first, { id: first, habitId: "walk", day, recordedAt: "2024-02-29T11:00:00Z" });
  const { habits } = await store.refresh();
  assert.equal(habits[0].completions.length, 1);
  assert.equal(await store.refresh(), null);
});

test("a save waits for a refresh that is already running", async () => {
  const { store, habits, sent, receive } = await setup();
  receive(first, { id: first, habitId: "walk", day, recordedAt: "2024-02-29T11:00:00Z" });
  const refreshing = store.refresh();
  const saving = store.save(habits, [record(habits[0], day, day)]);
  assert.equal((await refreshing).habits[0].completions.length, 1);
  assert.equal((await saving).rejected, true);
  assert.equal(sent.length, 0);
});

test("a link made by another app does not block the next completion, but blocks a stale edit", async () => {
  const { store, habits, sent, link } = await setup();
  const links = link();
  const saved = await store.save(habits, [record(habits[0], day, day)]);
  assert.equal(saved.rejected, false);
  assert.deepEqual(saved.habits[0].links, links);
  assert.deepEqual(
    sent.map(({ id }) => id),
    saved.habits[0].completions.map(({ id }) => id)
  );
  const stale = await store.save(habits, [{ ...habits[0], name: "Hike" }]);
  assert.equal(stale.rejected, true);
  assert.equal(sent.length, 1);
});

test("even a correctly sealed completion must have the same id inside and outside", async () => {
  const { store, receive, habits, sent } = await setup();
  receive(first, { id: second, habitId: "walk", day, recordedAt: "2024-02-29T11:00:00Z" });
  const loaded = await store.load();
  assert.equal(loaded.unreadable, 1);
  assert.deepEqual(loaded.habits, habits);
  const saved = await store.save(habits, [record(habits[0], day, day)]);
  assert.equal(saved.rejected, true);
  assert.equal(sent.length, 0);
});

test("a server cannot acknowledge an entry that was never sent", async () => {
  const { store, account } = await setup();
  account.request = async () =>
    Response.json({
      accepted: [{ kind: "habits", id: "unsent", seq: 2 }],
      rejected: [],
      cursor: 2,
      more: false,
      pull: [],
    });
  await assert.rejects(store.load(), /Unknown sync response/);
});

test("pagination stops immediately if the cursor repeats or goes backwards", async () => {
  const { store, account } = await setup();
  for (const cursor of [1, 0]) {
    let calls = 0;
    account.request = async () => {
      assert.equal(++calls, 1);
      return Response.json({ accepted: [], rejected: [], cursor, more: true, pull: [] });
    };
    await assert.rejects(store.load(), /Invalid sync cursor/);
    assert.equal(calls, 1);
  }
});

test("only an encryption conflict retries a load, and only once", async () => {
  const { store, account } = await setup();
  for (const [status, code, expected] of [
    [409, "ENCRYPTION_REQUIRED", 2],
    [400, "ENCRYPTION_REQUIRED", 1],
    [409, "CONFLICT", 1],
  ]) {
    let calls = 0;
    account.request = async () => {
      calls++;
      return Response.json({ error: code, code }, { status });
    };
    await assert.rejects(store.load(), expected === 1 ? /Sync failed/ : Error);
    assert.equal(calls, expected);
  }
});

test("an encryption conflict during save refreshes without resending the edit", async () => {
  const { store, account, habits } = await setup();
  const request = account.request;
  let writes = 0;
  let reads = 0;
  account.request = async (path, init) => {
    if (JSON.parse(init.body).push.length) {
      writes++;
      return Response.json({ error: "Key changed", code: "ENCRYPTION_REQUIRED" }, { status: 409 });
    }
    reads++;
    return request(path, init);
  };
  const saved = await store.save(habits, [record(habits[0], day, day)]);
  assert.equal(saved.rejected, true);
  assert.deepEqual(saved.habits, habits);
  assert.equal(writes, 1);
  assert.equal(reads, 2);
});

test("duplicate or older rows cannot replace a newer revision", async () => {
  const { store, account, receive } = await setup();
  receive(first, { id: first, habitId: "walk", day, recordedAt: "2024-02-29T11:00:00Z" });
  const latest = await store.load();
  for (const seq of [2, 1]) {
    account.request = async () =>
      Response.json({
        accepted: [],
        rejected: [],
        cursor: 2,
        more: false,
        pull: [{ kind: "completions", id: first, data: null, seq, updatedAt: seq }],
      });
    assert.deepEqual((await store.load()).habits, latest.habits);
  }
});

test("a conflicting completion uses the server revision and its tombstone", async () => {
  const { store, habits, account } = await setup();
  const request = account.request;
  account.request = async (path, init) => {
    const { push } = JSON.parse(init.body);
    if (!push.length) return request(path, init);
    const [{ id, kind }] = push;
    return Response.json({
      accepted: [],
      rejected: [{ kind, id, reason: "conflict", current: { data: null, seq: 2, updatedAt: 2 } }],
      cursor: 2,
      more: false,
      pull: [],
    });
  };
  const next = [record(habits[0], day, day)];
  const saved = await store.save(habits, next);
  assert.equal(saved.rejected, true);
  assert.deepEqual(saved.habits, habits);
  account.request = request;
  assert.equal((await store.save(habits, next)).rejected, true);
});
