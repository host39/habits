import assert from "node:assert/strict";
import test from "node:test";
import {
  habitSchema,
  scheduleSchema,
  syncRequestSchema,
  syncResponseSchema,
} from "@habits/contracts";

const habit = {
  id: "h",
  name: "Walk",
  archived: false,
  group: "Health",
  schedules: [
    { starts: "2026-01-01", cadence: "daily", days: [], target: 1, perDay: 1, rule: "FREQ=DAILY" },
  ],
  links: [{ app: "taskies", server: "https://example.test", id: "task" }],
};

test("habit data excludes completion history and malformed links", () => {
  assert.deepEqual(habitSchema.parse(habit), habit);
  assert.equal(habitSchema.safeParse({ ...habit, completions: [] }).success, false);
  assert.equal(
    habitSchema.safeParse({
      ...habit,
      links: [{ ...habit.links[0], server: "https://user@example.test" }],
    }).success,
    false
  );
});

test("schedule rules match the API's canonical cadence, interval and weekday order", () => {
  const [daily] = habit.schedules;
  for (const [fields, rule] of [
    [{ cadence: "daily" }, "FREQ=DAILY"],
    [{ cadence: "alternate" }, "FREQ=DAILY;INTERVAL=2"],
    [{ cadence: "weekly", target: 3 }, "FREQ=WEEKLY"],
    [{ cadence: "custom", interval: 1 }, "FREQ=DAILY"],
    [{ cadence: "custom", interval: 365 }, "FREQ=DAILY;INTERVAL=365"],
    [{ cadence: "days", days: [0, 5, 1] }, "FREQ=WEEKLY;BYDAY=MO,FR,SU"],
  ]) {
    const schedule = { ...daily, ...fields, rule };
    assert.deepEqual(scheduleSchema.parse(schedule), schedule);
    assert.equal(scheduleSchema.safeParse({ ...schedule, rule: "FREQ=MONTHLY" }).success, false);
  }
  for (const fields of [
    { cadence: "daily", rule: "FREQ=WEEKLY" },
    { cadence: "alternate", rule: "FREQ=DAILY" },
    { cadence: "custom", rule: "FREQ=DAILY;INTERVAL=undefined" },
    { cadence: "custom", interval: 1, rule: "FREQ=DAILY;INTERVAL=1" },
    { cadence: "custom", interval: 3, rule: "FREQ=DAILY;INTERVAL=2" },
    { cadence: "days", days: [0, 1], rule: "FREQ=WEEKLY;BYDAY=SU,MO" },
    { cadence: "days", days: [1], rule: "FREQ=WEEKLY;BYDAY=MO,TU" },
  ]) {
    assert.equal(scheduleSchema.safeParse({ ...daily, ...fields }).success, false);
  }
});

test("a push identifies its record and deletes only with explicit null", () => {
  const change = { kind: "habits", id: "h", updatedAt: 100, base: null };
  for (const data of [habit, null]) {
    const request = { push: [{ ...change, data }] };
    assert.deepEqual(syncRequestSchema.parse(request), request);
  }
  for (const invalid of [
    change,
    { ...change, data: habit, id: "b" },
    { ...change, data: habit, kind: "completions" },
  ]) {
    assert.equal(syncRequestSchema.safeParse({ push: [invalid] }).success, false);
  }
});

test("sync preserves independent rejection details and completion events", () => {
  const current = { data: null, seq: 1, updatedAt: 100 };
  const event = {
    id: "e",
    habitId: habit.id,
    day: "2026-02-03",
    recordedAt: "2026-02-03T09:00:00+05:30",
  };
  const response = {
    cursor: 3,
    more: false,
    accepted: [{ kind: "habits", id: "new", seq: 3 }],
    rejected: [
      { kind: "habits", id: "old", reason: "conflict", current },
      { kind: "unknown", id: "bad", reason: "invalid", message: "Invalid kind." },
    ],
    pull: [{ kind: "completions", id: event.id, seq: 2, data: event, updatedAt: 101 }],
  };
  assert.deepEqual(syncResponseSchema.parse(response), response);
  assert.equal(
    syncResponseSchema.safeParse({
      ...response,
      rejected: [{ ...response.rejected[0], current: undefined }],
    }).success,
    false
  );
});
