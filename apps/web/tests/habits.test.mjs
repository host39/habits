import assert from "node:assert/strict";
import test from "node:test";
import { indexedDB } from "fake-indexeddb";
import "./support.mjs";

const {
  atRisk,
  dayState,
  forget,
  scheduled,
  settled,
  toggle,
  description,
  slot,
  due,
  streaks,
  weeklyCount,
  record,
  undo,
  count,
  period,
  frequencies,
  nextDue,
  recurrence,
  shiftDay,
} = await import("@web/habits/model");
const { validHabit, validCompletion } = await import("@habits/wasm");
const { load, save } = await import("@web/habits/storage");
const event = (day, id) => ({ day, id, recordedAt: `${day}T12:00:00.000Z` });
const habit = {
  id: "one",
  name: "Read",
  group: "Mind",
  schedules: [
    {
      starts: "2026-12-07",
      cadence: "days",
      days: [1, 3, 5],
      target: 3,
      perDay: 1,
      rule: "FREQ=WEEKLY;BYDAY=MO,WE,FR",
    },
  ],
  completions: [event("2026-12-07", "a"), event("2026-12-09", "b"), event("2026-12-11", "c")],
  archived: false,
};

test("streaks skip unscheduled days and break only on a missed scheduled day", () => {
  assert.equal(streaks(habit, "2026-12-13").current, 3);
  assert.equal(streaks(habit, "2026-12-15").current, 0);
  assert.equal(streaks(habit, "2026-12-15").best, 3);
  assert.equal(nextDue(habit, "2026-12-11"), "2026-12-14");
  assert.equal(period(habit, "2026-12-07", "2026-12-15").success, 75);
  assert.equal(scheduled({ ...habit, archived: true }, "2026-12-11"), true);
});

test("cadence and daily target changes take effect from their start date", () => {
  const changed = {
    ...habit,
    schedules: [
      ...habit.schedules,
      {
        starts: "2026-12-14",
        cadence: "daily",
        days: [],
        target: 1,
        perDay: 2,
        rule: "FREQ=DAILY",
      },
    ],
  };
  assert.equal(scheduled(changed, "2026-12-12"), false);
  assert.equal(scheduled(changed, "2026-12-14"), true);
  assert.equal(description(changed, "2026-12-06"), "No Schedule");
  assert.equal(description(changed, "2026-12-12"), "Mon, Wed And Fri");
  assert.equal(description(changed, "2026-12-14"), "Daily");
  assert.equal(description(changed), "Daily");
  const once = record(changed, "2026-12-14", "2026-12-14");
  assert.equal(count(once, "2026-12-14"), 1);
  assert.equal(streaks(once, "2026-12-14").current, 3);
  const twice = record(once, "2026-12-14", "2026-12-14");
  assert.equal(streaks(twice, "2026-12-14").current, 4);
  assert.equal(count(undo(twice, "2026-12-14", "2026-12-14"), "2026-12-14"), 1);
  assert.equal(count(record(twice, "2026-12-15", "2026-12-14"), "2026-12-15"), 0);
});

test("an open day puts a streak at risk but is not a miss yet", () => {
  assert.equal(atRisk(habit, "2026-12-13"), false);
  assert.equal(atRisk(habit, "2026-12-14"), true);
  assert.equal(atRisk({ ...habit, completions: [] }, "2026-12-14"), false);
  assert.equal(settled(habit, "2026-12-07", "2026-12-14").success, 100);
  const finished = record(habit, "2026-12-14", "2026-12-14");
  assert.equal(atRisk(finished, "2026-12-14"), false);
  assert.equal(settled(finished, "2026-12-07", "2026-12-14").expected, 4);
  assert.equal(settled(habit, "2026-12-07", "2026-12-15").success, 75);
});

test("each tracker day has one state", () => {
  const twice = {
    ...habit,
    schedules: [{ ...habit.schedules[0], perDay: 2 }],
    completions: [
      event("2026-12-07", "a"),
      event("2026-12-07", "b"),
      event("2026-12-09", "c"),
      event("2026-12-14", "d"),
    ],
  };
  const states = (value, days) =>
    days.map((day) => dayState(value, `2026-12-${day}`, "2026-12-14"));
  assert.deepEqual(states(twice, ["06", "07", "08", "09", "11", "14", "15", "16"]), [
    "blank",
    "done",
    "off",
    "partial",
    "missed",
    "due-partial",
    "blank",
    "upcoming",
  ]);
  assert.deepEqual(states(habit, ["14"]), ["due"]);
  assert.deepEqual(states(record(habit, "2026-12-14", "2026-12-14"), ["14"]), ["done-today"]);
  assert.deepEqual(states({ ...habit, archived: true }, ["14", "16"]), ["off", "blank"]);
  const weekly = { ...habit, schedules: [quota] };
  assert.deepEqual(states(weekly, ["07", "08", "14", "16"]), ["done", "off", "off", "blank"]);
});

test("a check fills the daily target and unchecking reopens it", () => {
  const twice = { ...habit, schedules: [{ ...habit.schedules[0], perDay: 2 }], completions: [] };
  const day = "2026-12-14";
  const full = toggle(twice, day, day);
  assert.equal(count(full, day), 2);
  assert.equal(count(toggle(full, day, day), day), 1);
  const extra = record(full, day, day);
  assert.equal(count(toggle(extra, day, day), day), 1);
  assert.equal(toggle(twice, "2026-12-15", day), twice);
  assert.equal(toggle({ ...twice, archived: true }, day, day).completions.length, 0);
});

test("forgetting an event removes only that event", () => {
  assert.deepEqual(
    forget(habit, "b").completions.map(({ id }) => id),
    ["a", "c"]
  );
  const archived = { ...habit, archived: true };
  assert.equal(forget(archived, "b"), archived);
});

test("extra unscheduled completions count in totals but not scheduled success", () => {
  const extra = record(habit, "2026-12-12", "2026-12-14");
  assert.equal(count(extra, "2026-12-12"), 1);
  assert.equal(period(extra, "2026-12-07", "2026-12-13").completions, 4);
  assert.equal(period(extra, "2026-12-07", "2026-12-13").success, 100);
  assert.equal(frequencies(extra)[5], 1);
});

const quota = {
  starts: "2026-12-07",
  cadence: "weekly",
  days: [],
  target: 2,
  perDay: 1,
  rule: "FREQ=WEEKLY",
};
test("weekly streaks run in weeks and survive an unfinished week", () => {
  const weekly = {
    ...habit,
    schedules: [quota],
    completions: [event("2026-12-14", "x"), event("2026-12-15", "y")],
  };
  assert.equal(weeklyCount(weekly, "2026-12-16"), 2);
  assert.equal(due(weekly, "2026-12-16"), false);
  assert.equal(nextDue(weekly, "2026-12-16"), "2026-12-21");
  assert.equal(streaks(weekly, "2026-12-16").current, 1);
  assert.equal(streaks(weekly, "2026-12-27").current, 1);
  assert.equal(streaks(weekly, "2026-12-28").current, 0);
  assert.equal(streaks(weekly, "2026-12-28").best, 1);
  assert.deepEqual(period(weekly, "2026-12-01", "2026-12-16"), {
    completions: 2,
    expected: 4,
    complete: 2,
    success: 50,
  });
});

test("weekly goals credit distinct days only after each daily goal is met", () => {
  const weekly = { ...habit, schedules: [{ ...quota, perDay: 2 }] };
  assert.equal(weeklyCount(weekly, "2026-12-11"), 0);
  assert.equal(nextDue(weekly, "2026-12-11"), "2026-12-11");
  const corrected = ["07", "07", "09", "11"].reduce(
    (edited, day) => record(edited, `2026-12-${day}`, "2026-12-13"),
    weekly
  );
  assert.equal(weeklyCount(corrected, "2026-12-07"), 1);
  assert.equal(weeklyCount(corrected, "2026-12-13"), 2);
  assert.equal(slot(corrected, "2026-12-11"), false);
  assert.deepEqual(period(corrected, "2026-12-07", "2026-12-13"), {
    completions: 7,
    expected: 2,
    complete: 2,
    success: 100,
  });
  assert.equal(streaks(corrected, "2026-12-14").current, 1);
  const reverted = undo(undo(corrected, "2026-12-09", "2026-12-14"), "2026-12-11", "2026-12-14");
  assert.equal(streaks(reverted, "2026-12-14").current, 0);
  assert.equal(period(reverted, "2026-12-07", "2026-12-14").success, 50);
});

test("switching away from a weekly goal cancels pending slots without creating earlier misses", () => {
  const weekly = { ...habit, completions: [], schedules: [{ ...quota, target: 3 }] };
  const daily = {
    ...weekly,
    schedules: [
      ...weekly.schedules,
      { ...quota, starts: "2026-12-10", cadence: "daily", rule: "FREQ=DAILY" },
    ],
  };
  const before = period(weekly, "2026-12-07", "2026-12-09");
  assert.equal(before.expected, 0);
  assert.deepEqual(period(daily, "2026-12-07", "2026-12-09"), before);
  assert.equal(slot(daily, "2026-12-09"), false);
  assert.equal(period(daily, "2026-12-07", "2026-12-10").expected, 1);
});

test("a smaller target preserves expired slots and accepts a still-needed credit", () => {
  const weekly = { ...habit, completions: [], schedules: [{ ...quota, target: 7 }] };
  const reduced = {
    ...weekly,
    schedules: [...weekly.schedules, { ...quota, starts: "2026-12-10", target: 1 }],
  };
  const before = period(weekly, "2026-12-07", "2026-12-09");
  assert.equal(before.expected, 3);
  assert.deepEqual(period(reduced, "2026-12-07", "2026-12-09"), before);
  assert.equal(due(reduced, "2026-12-10"), true);
  assert.equal(nextDue(reduced, "2026-12-10"), "2026-12-10");
  const completed = record(reduced, "2026-12-10", "2026-12-10");
  assert.deepEqual(period(completed, "2026-12-07", "2026-12-13"), {
    completions: 1,
    expected: 4,
    complete: 1,
    success: 25,
  });
  assert.equal(due(completed, "2026-12-11"), false);
  assert.equal(nextDue(completed, "2026-12-11"), "2026-12-14");
  assert.equal(streaks(completed, "2026-12-14").current, 0);
  const earned = record(reduced, "2026-12-07", "2026-12-10");
  assert.equal(due(earned, "2026-12-10"), false);
  assert.equal(nextDue(earned, "2026-12-10"), "2026-12-14");
  assert.equal(period(earned, "2026-12-07", "2026-12-13").expected, 3);
});

test("raising a target late keeps prior streaks and only claims dates still available", () => {
  const increased = {
    ...habit,
    completions: [event("2026-12-07", "a")],
    schedules: [
      { ...quota, target: 1 },
      { ...quota, starts: "2026-12-12", target: 7 },
    ],
  };
  assert.equal(streaks(increased, "2026-12-11").current, 1);
  assert.equal(period(increased, "2026-12-07", "2026-12-11").expected, 1);
  assert.equal(nextDue(increased, "2026-12-10"), "2026-12-12");
  assert.equal(period(increased, "2026-12-07", "2026-12-13").expected, 3);
  const met = record(record(increased, "2026-12-12", "2026-12-13"), "2026-12-13", "2026-12-13");
  assert.equal(streaks(met, "2026-12-13").current, 1);
  assert.equal(period(met, "2026-12-07", "2026-12-13").success, 100);
});

test("a later target increase only uses remaining days before a cadence change", () => {
  const revised = {
    ...habit,
    schedules: [
      { ...quota, target: 1 },
      { ...quota, starts: "2026-12-10", target: 7 },
      { ...quota, starts: "2026-12-11", cadence: "daily", rule: "FREQ=DAILY" },
    ],
  };
  assert.equal(slot(revised, "2026-12-09"), false);
  assert.equal(slot(revised, "2026-12-10"), true);
  assert.deepEqual(period(revised, "2026-12-07", "2026-12-11"), {
    completions: 3,
    expected: 3,
    complete: 2,
    success: 67,
  });
});

test("quota slots belong to exactly one day even across month and year boundaries", () => {
  const weekly = {
    ...habit,
    schedules: [{ ...quota, starts: "2026-12-28", target: 3 }],
    completions: [event("2026-12-30", "a")],
  };
  assert.deepEqual(period(weekly, "2026-12-28", "2026-12-31"), {
    completions: 1,
    expected: 1,
    complete: 1,
    success: 100,
  });
  assert.deepEqual(period(weekly, "2027-01-01", "2027-01-03"), {
    completions: 0,
    expected: 2,
    complete: 0,
    success: 0,
  });
  const dates = Array.from({ length: 7 }, (_, index) => shiftDay("2026-12-28", index));
  assert.deepEqual(
    dates.filter((day) => slot(weekly, day)),
    ["2026-12-30", "2027-01-02", "2027-01-03"]
  );
  assert.equal(period(weekly, dates[0], dates[6]).success, 33);
});

test("starting late caps weekly targets and a cadence switch isolates daily credit", () => {
  const weekly = {
    ...habit,
    schedules: [...habit.schedules, { ...quota, starts: "2026-12-12", target: 5 }],
  };
  assert.equal(weeklyCount(weekly, "2026-12-12"), 0);
  assert.deepEqual(period(weekly, "2026-12-07", "2026-12-13"), {
    completions: 3,
    expected: 5,
    complete: 3,
    success: 60,
  });
  const met = record(record(weekly, "2026-12-12", "2026-12-13"), "2026-12-13", "2026-12-13");
  assert.equal(streaks(met, "2026-12-13").current, 1);
  assert.equal(streaks(met, "2026-12-13").best, 1);
});

test("RRULE values use a stable weekday order and custom intervals use calendar dates", () => {
  assert.equal(
    recurrence({ ...habit.schedules[0], days: [0, 5, 1] }),
    "FREQ=WEEKLY;BYDAY=MO,FR,SU"
  );
  assert.equal(recurrence(quota), "FREQ=WEEKLY");
  assert.equal(recurrence({ ...quota, cadence: "alternate" }), "FREQ=DAILY;INTERVAL=2");
  assert.equal(recurrence({ ...quota, cadence: "daily" }), "FREQ=DAILY");
  const schedule = {
    ...quota,
    cadence: "custom",
    starts: "2028-02-28",
    interval: 3,
    rule: "FREQ=DAILY;INTERVAL=3",
  };
  assert.equal(recurrence(schedule), schedule.rule);
  const custom = { ...habit, schedules: [schedule], completions: [] };
  assert.equal(nextDue(custom, "2026-01-01"), "2028-02-28");
  assert.equal(nextDue(custom, "2028-02-29"), "2028-03-02");
  assert.equal(period(custom, "2028-02-29", "2028-03-01").success, null);
  assert.equal(nextDue({ ...custom, archived: true }, "2028-02-28"), null);
  assert.equal(scheduled(custom, "2028-03-05"), true);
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

test("local profiles and the domain agree without rewriting older records", async () => {
  const { completions, ...record } = habit;
  let stored;
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: () => assert.fail("older data must remain available for download"),
  };
  for (const [changes, eventChanges, expected] of [
    [{}, {}, true],
    [{ id: "one.~_2", name: "🌱".repeat(60) }, { recordedAt: "2026-12-07T10:00:00-02:00" }, true],
    [{ name: "" }, {}, false],
    [{ name: "   " }, {}, false],
    [{ name: "Read\nMore" }, {}, false],
    [{ name: "🌱".repeat(61) }, {}, false],
    [{ id: "../one" }, {}, false],
    [{ links: [{}] }, {}, false],
    [{}, { id: "a b" }, false],
    [{}, { recordedAt: "2026-12-07" }, false],
    [{}, { day: "2026-11-31" }, false],
  ]) {
    const data = { ...record, ...changes };
    const completion = { ...completions[0], ...eventChanges };
    const accepted =
      validHabit(JSON.stringify(data)) &&
      validCompletion(JSON.stringify({ ...completion, habitId: data.id }));
    assert.equal(accepted, expected);
    const profile = [{ ...data, completions: [completion] }];
    stored = JSON.stringify(profile);
    if (accepted) assert.deepEqual(load().habits, profile);
    else {
      assert.throws(load, /Invalid habit data/);
      assert.equal(await save(profile, stored), "error");
    }
  }
});

test("IDs are nonempty and unique within each profile or habit", async () => {
  const separate = { ...habit, id: "two" };
  let stored = JSON.stringify([habit, separate]);
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: () => assert.fail("a rejected ID must not replace saved data"),
  };
  assert.deepEqual(load().habits, [habit, separate]);
  for (const invalid of [
    [habit, habit],
    [{ ...habit, completions: [{ ...habit.completions[0], habitId: "other" }] }],
    [{ ...habit, id: "" }],
    [{ ...habit, id: "  " }],
    [{ ...habit, completions: [event("2026-12-07", "")] }],
    [{ ...habit, completions: [event("2026-12-07", " ")] }],
    [{ ...habit, completions: [event("2026-12-07", "same"), event("2026-12-09", "same")] }],
  ]) {
    stored = JSON.stringify(invalid);
    assert.throws(load, /Invalid habit data/);
    assert.equal(await save(invalid, stored), "error");
  }
});

test("storage validates recurrence and reminder fields on both read and write", async () => {
  const custom = { ...quota, cadence: "custom", interval: 365, rule: "FREQ=DAILY;INTERVAL=365" };
  const valid = { ...habit, reminder: "23:59", schedules: [custom] };
  let stored = JSON.stringify([valid]);
  globalThis.localStorage = {
    getItem: () => stored,
    setItem: () => assert.fail("invalid profiles must never overwrite local data"),
  };
  assert.deepEqual(load().habits, [valid]);
  for (const changes of [
    { reminder: "24:00" },
    { reminder: "10:60" },
    { schedules: [{ ...custom, interval: 366, rule: "FREQ=DAILY;INTERVAL=366" }] },
    { schedules: [{ ...custom, interval: 0, rule: "FREQ=DAILY;INTERVAL=0" }] },
    { schedules: [{ ...custom, rule: undefined }] },
    { schedules: [{ ...custom, starts: "0001-01-01" }] },
    { schedules: [{ ...custom, rule: "FREQ=WEEKLY" }] },
    { schedules: [{ ...quota, cadence: "days", days: [], rule: "FREQ=WEEKLY;BYDAY=" }] },
    { schedules: [{ ...quota, cadence: "days", days: [1, 1], rule: "FREQ=WEEKLY;BYDAY=MO" }] },
    { schedules: [custom, custom] },
  ]) {
    const invalid = [{ ...valid, ...changes }];
    stored = JSON.stringify(invalid);
    assert.throws(load, /Invalid habit data/);
    assert.equal(await save(invalid, stored), "error");
  }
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

test("exercise history, corrections and totals agree on multi-completion days", () => {
  const exercise = {
    ...habit,
    name: "Exercise",
    schedules: [{ ...habit.schedules[0], perDay: 2 }],
    completions: [],
  };
  const today = "2026-12-13";
  const days = ["2026-12-07", "2026-12-09", "2026-12-11"];
  const tracked = [days[0], days[0], days[1], days[2], days[2]].reduce(
    (value, date) => record(value, date, today),
    exercise
  );
  const summarize = (value) => period(value, "2026-12-01", today);
  assert.deepEqual(
    days.map((day) => count(tracked, day)),
    [2, 1, 2]
  );
  assert.deepEqual(summarize(tracked), { completions: 5, expected: 3, complete: 2, success: 67 });
  assert.equal(streaks(tracked, today).current, 1);
  const corrected = record(tracked, days[1], today);
  assert.deepEqual(summarize(corrected), {
    completions: 6,
    expected: 3,
    complete: 3,
    success: 100,
  });
  assert.equal(streaks(corrected, today).current, 3);
  assert.equal(nextDue(corrected, today), "2026-12-14");
  assert.deepEqual(undo(corrected, days[1], today), tracked);
  assert.equal(record(tracked, "2026-12-14", today), tracked);
});

test("a new draft cannot be submitted twice after an uncertain save", async () => {
  const { draftConflict } = await import(new URL("../src/habits/save-gate.ts", import.meta.url));
  assert.equal(draftConflict([], null, habit.id), null);
  assert.equal(draftConflict([habit], null, habit.id), "saved");
  assert.equal(draftConflict([habit], habit, habit.id), null);
  assert.equal(draftConflict([{ ...habit, name: "Updated" }], habit, habit.id), "changed");
  assert.equal(draftConflict([], habit, habit.id), "changed");
});
