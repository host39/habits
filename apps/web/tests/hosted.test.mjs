import assert from "node:assert/strict";
import test from "node:test";
import { syncRequestSchema } from "@habits/contracts";
import "./support.mjs";

const { record, undo, nextDue } = await import("@web/habits/model");
const { hosted } = await import("@web/habits/hosted");

const day = "2024-02-29";
const first = "occurrence-84e3e866351b814e1277e110d9265a5e21467495c4fe0db6b0ea1b7f98f610c1";
const second = "occurrence-9c05db55cbcc04d35fa73d43eb234f16f8f57cc2a698482ac6b0ecf487bc006d";
const daily = { starts: day, cadence: "daily", days: [], target: 1, perDay: 2, rule: "FREQ=DAILY" };

async function setup(schedule = daily) {
  const habit = {
    id: "walk",
    name: "Walk",
    group: "Health",
    archived: false,
    schedules: [schedule],
  };
  const pull = [{ kind: "habits", id: habit.id, data: habit, seq: 1, updatedAt: 1 }];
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
  const store = hosted(account, { status: "off", kid: null, follow: async () => "off" });
  function receive(id, data) {
    pull.push({ kind: "completions", id, data, seq: ++seq, updatedAt: seq });
  }
  function link() {
    const links = [{ app: "taskies", server: "https://tasks.example.org", id: "habits-walk" }];
    pull.push({
      kind: "habits",
      id: habit.id,
      data: { ...habit, links },
      seq: ++seq,
      updatedAt: seq,
    });
    return links;
  }
  const { habits } = await store.load();
  return { store, habits, sent, receive, link };
}

test("scheduled slots match Taskies, replay once and leave voluntary logs independent", async () => {
  const { store, habits, sent } = await setup();
  const next = [record(habits[0], day, day)];
  const once = await store.save(habits, next);
  assert.equal(sent[0].base, null);
  assert.deepEqual(sent[0].data, { ...next[0].completions[0], id: first, habitId: "walk" });
  assert.equal(nextDue(once.habits[0], day), day);
  const replay = await store.save(habits, next);
  assert.equal(replay.rejected, true);
  assert.deepEqual(replay.habits, once.habits);
  const twice = record(replay.habits[0], day, day);
  const extra = record(twice, day, day);
  const saved = await store.save(replay.habits, [extra]);
  assert.deepEqual(
    sent.map(({ id }) => id),
    [first, second, extra.completions[2].id]
  );
  assert.equal(nextDue(saved.habits[0], day), "2024-03-01");
});

test("undo keeps surviving slots and deliberate re-add uses the tombstone revision", async () => {
  const { store, habits, sent, receive } = await setup();
  const once = await store.save(habits, [record(habits[0], day, day)]);
  const removed = await store.save(once.habits, [undo(once.habits[0], day, day)]);
  assert.equal(sent[1].id, first);
  assert.equal(sent[1].base, 2);
  assert.equal(sent[1].data, null);
  assert.equal(removed.habits[0].completions.length, 0);
  receive(second, { ...sent[0].data, id: second });
  const loaded = await store.load();
  const restored = await store.save(loaded.habits, [record(loaded.habits[0], day, day)]);
  assert.equal(sent[2].base, 3);
  assert.equal(sent[2].id, first);
  assert.deepEqual(
    restored.habits[0].completions.map(({ id }) => id),
    [second, first]
  );
});

test("an unseen undo blocks stale creation even when both snapshots look empty", async () => {
  const { store, habits, sent, receive } = await setup();
  receive(first, null);
  const next = [record(habits[0], day, day)];
  const stale = await store.save(habits, next);
  assert.equal(stale.rejected, true);
  assert.equal((await store.save(habits, next)).rejected, true);
  assert.equal(sent.length, 0);
  await store.save(stale.habits, [record(stale.habits[0], day, day)]);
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
      [first, next.completions[1].id]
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
  const habits = await store.refresh();
  assert.equal(habits[0].completions.length, 1);
  assert.equal(await store.refresh(), null);
});

test("a save waits for a refresh that is already running", async () => {
  const { store, habits, sent, receive } = await setup();
  receive(first, { id: first, habitId: "walk", day, recordedAt: "2024-02-29T11:00:00Z" });
  const refreshing = store.refresh();
  const saving = store.save(habits, [record(habits[0], day, day)]);
  assert.equal((await refreshing)[0].completions.length, 1);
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
    [first]
  );
  const stale = await store.save(habits, [{ ...habits[0], name: "Hike" }]);
  assert.equal(stale.rejected, true);
  assert.equal(sent.length, 1);
});
