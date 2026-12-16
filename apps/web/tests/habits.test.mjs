import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB } from "fake-indexeddb";

const { scheduled, due, streak, success, weeklyCount, record, undo, count, period, frequencies } =
  await import(new URL("../src/habits/model.ts", import.meta.url));
const { load, save } = await import(new URL("../src/habits/storage.ts", import.meta.url));
const event = (day, id) => ({ day, id, recordedAt: `${day}T12:00:00.000Z` });
const habit = {
  id: "one",
  name: "Read",
  group: "Mind",
  schedules: [{ starts: "2026-12-07", cadence: "days", days: [1, 3, 5], target: 3, perDay: 1 }],
  completions: [event("2026-12-07", "a"), event("2026-12-09", "b"), event("2026-12-11", "c")],
  archived: false,
};

test("streaks skip unscheduled days and break only on a missed scheduled day", () => {
  assert.equal(streak(habit, "2026-12-13"), 3);
  assert.equal(streak(habit, "2026-12-15"), 0);
  assert.equal(success(habit, "2026-12-15"), 75);
  assert.equal(scheduled({ ...habit, archived: true }, "2026-12-11"), true);
});

test("cadence and daily target changes take effect from their start date", () => {
  const changed = {
    ...habit,
    schedules: [
      ...habit.schedules,
      { starts: "2026-12-14", cadence: "daily", days: [], target: 1, perDay: 2 },
    ],
  };
  assert.equal(scheduled(changed, "2026-12-12"), false);
  assert.equal(scheduled(changed, "2026-12-14"), true);
  const once = record(changed, "2026-12-14", "2026-12-14");
  assert.equal(count(once, "2026-12-14"), 1);
  assert.equal(streak(once, "2026-12-14"), 3);
  const twice = record(once, "2026-12-14", "2026-12-14");
  assert.equal(streak(twice, "2026-12-14"), 4);
  assert.equal(count(undo(twice, "2026-12-14", "2026-12-14"), "2026-12-14"), 1);
  assert.equal(count(record(twice, "2026-12-15", "2026-12-14"), "2026-12-15"), 0);
});

test("extra unscheduled completions count in totals but not scheduled success", () => {
  const extra = record(habit, "2026-12-12", "2026-12-14");
  assert.equal(count(extra, "2026-12-12"), 1);
  assert.equal(period(extra, "2026-12-07", "2026-12-13").completions, 4);
  assert.equal(period(extra, "2026-12-07", "2026-12-13").success, 100);
  assert.equal(frequencies(extra)[5], 1);
});

test("weekly targets do not claim a daily streak or success percentage", () => {
  const weekly = {
    ...habit,
    schedules: [{ starts: "2026-12-07", cadence: "weekly", days: [], target: 2, perDay: 1 }],
    completions: [event("2026-12-14", "x"), event("2026-12-15", "y")],
  };
  assert.equal(weeklyCount(weekly, "2026-12-16"), 2);
  assert.equal(due(weekly, "2026-12-16"), false);
  assert.equal(streak(weekly, "2026-12-16"), null);
  assert.equal(period(weekly, "2026-12-01", "2026-12-16").success, null);
});

test("concurrent tabs cannot overwrite each other without Web Locks", async () => {
  let stored = null;
  globalThis.indexedDB = indexedDB;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: (_key, value) => {
      stored = value;
    },
  };
  const expected = load().revision;
  const first = { ...habit, name: "First Tab" };
  const second = { ...habit, name: "Second Tab" };
  const results = await Promise.all([save([first], expected), save([second], expected)]);
  assert.deepEqual(results.sort(), ["conflict", "saved"]);
  assert.ok(["First Tab", "Second Tab"].includes(load().habits[0].name));
  assert.equal(await save([habit], expected), "conflict");
});

test("Web Locks use the same transactional conflict check", async () => {
  let locked = 0;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        request: async (_name, _options, run) => {
          locked++;
          return run();
        },
      },
    },
  });
  const snapshot = load();
  assert.equal(await save([habit], snapshot.revision), "saved");
  assert.equal(locked, 1);
  assert.equal(await save([], snapshot.revision), "conflict");
});

test("local storage validates dates and preserves unreadable data", () => {
  let stored = JSON.stringify([habit]);
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: (_key, value) => {
      stored = value;
    },
  };
  assert.deepEqual(load().habits, [habit]);
  stored = JSON.stringify([
    { ...habit, schedules: [{ ...habit.schedules[0], starts: "2026-02-31" }] },
  ]);
  assert.throws(() => load());
  assert.match(stored, /2026-02-31/);
});

test("missing IndexedDB denies writes instead of risking data", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  const original = globalThis.indexedDB;
  globalThis.indexedDB = undefined;
  assert.equal(await save([habit], null), "unavailable");
  globalThis.indexedDB = original;
});

test("a blocked open never writes if its success event later arrives", async () => {
  let wrote = false;
  let closed = false;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  globalThis.indexedDB = {
    open() {
      const request = {
        result: {
          close() {
            closed = true;
          },
          transaction() {
            wrote = true;
          },
        },
      };
      queueMicrotask(() => {
        request.onblocked();
        request.onsuccess();
      });
      return request;
    },
  };
  assert.equal(await save([habit], null), "unavailable");
  assert.equal(wrote, false);
  assert.equal(closed, true);
});

test("transaction abort after a local write reports an uncertain save", async () => {
  let stored = null;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: (_key, value) => {
      stored = value;
    },
  };
  globalThis.indexedDB = {
    open() {
      const request = {
        result: {
          close() {},
          transaction() {
            const tx = {
              objectStore() {
                return {
                  get() {
                    const read = {};
                    queueMicrotask(() => {
                      read.onsuccess();
                      tx.onabort();
                    });
                    return read;
                  },
                };
              },
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  assert.equal(await save([habit], null), "uncertain");
  assert.deepEqual(load().habits, [habit]);
});

test("one tab ignores a second write while the first save is pending", async () => {
  const { createSaveGate } = await import(new URL("../src/habits/save-gate.ts", import.meta.url));
  const gate = createSaveGate();
  let finish;
  let writes = 0;
  const first = gate(async () => {
    writes++;
    await new Promise((resolve) => {
      finish = resolve;
    });
    return true;
  });
  assert.equal(
    await gate(async () => {
      writes++;
      return true;
    }),
    false
  );
  assert.equal(writes, 1);
  finish();
  assert.equal(await first, true);
  assert.equal(
    await gate(async () => {
      writes++;
      return true;
    }),
    true
  );
  assert.equal(writes, 2);
});
