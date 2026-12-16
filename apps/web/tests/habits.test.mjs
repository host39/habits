import assert from "node:assert/strict";
import test from "node:test";

const { scheduled, due, streak, success, weeklyCount, record, undo, count, period, frequencies } =
  await import(new URL("../src/habits/model.ts", import.meta.url));
const { load, save } = await import(new URL("../src/habits/storage.ts", import.meta.url));
const event = (day, id) => ({ day, id, at: `${day}T12:00:00.000Z` });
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

test("local storage validates dates and preserves unreadable data", () => {
  let stored = "";
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: (_key, value) => {
      stored = value;
    },
  };
  assert.equal(save([habit]), true);
  assert.deepEqual(load(), [habit]);
  stored = JSON.stringify([
    { ...habit, schedules: [{ ...habit.schedules[0], starts: "2026-02-31" }] },
  ]);
  assert.throws(() => load());
  assert.match(stored, /2026-02-31/);
});
