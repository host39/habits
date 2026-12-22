import assert from "node:assert/strict";
import test from "node:test";
import {
  habitSchema,
  habitSummarySchema,
  scheduleSchema,
  syncRequestSchema,
  syncResponseSchema,
  taskiesCapabilitySchema,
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
});

test("habit summaries accept forecasts beyond the final stored year", () => {
  const summary = { totalCompletions: 1, lastCompletion: "2100-12-31" };
  assert.deepEqual(habitSummarySchema.parse(summary), summary);
  for (const nextOccurrence of [null, "2101-01-01"]) {
    const forecast = { ...summary, nextOccurrence };
    assert.deepEqual(habitSummarySchema.parse(forecast), forecast);
  }
  assert.equal(
    habitSummarySchema.safeParse({ ...summary, nextOccurrence: "2101-02-29" }).success,
    false
  );
});

test("linked records require canonical origins or base paths and distinct identities", () => {
  const [link] = habit.links;
  for (const server of [
    "https://example.test/base",
    "http://localhost:3000",
    "http://127.0.0.1",
    "http://[::1]:4000",
    `https://example.test/${"a".repeat(2027)}`,
  ]) {
    assert.equal(
      habitSchema.safeParse({ ...habit, links: [{ ...link, server }] }).success,
      true,
      server
    );
  }
  for (const server of [
    "http://example.test",
    "http://127.0.0.2",
    "https://EXAMPLE.test",
    "https://example.test:443",
    "https://example.test/",
    "https://example.test/base/",
    "https://example.test/../base",
    "https://user@example.test",
    "https://@example.test",
    "https://example.test?",
    "https://example.test#",
    "https://example.test?key=value",
    "https://example.test#fragment",
    `https://example.test/${"a".repeat(2028)}`,
  ]) {
    assert.equal(
      habitSchema.safeParse({ ...habit, links: [{ ...link, server }] }).success,
      false,
      server
    );
  }
  for (const invalid of [
    { ...link, id: "  \u2003" },
    { ...link, id: "a\nb" },
    { ...link, token: "extra" },
  ]) {
    assert.equal(habitSchema.safeParse({ ...habit, links: [invalid] }).success, false);
  }
  assert.equal(habitSchema.safeParse({ ...habit, links: [link, link] }).success, false);
  assert.equal(
    habitSchema.safeParse({ ...habit, links: [link, { ...link, app: "milestones" }] }).success,
    true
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

test("link setup requires the Habits capability and explicit consent state", () => {
  for (const enabled of [false, true]) {
    const capability = { app: "habits", enabled };
    assert.deepEqual(taskiesCapabilitySchema.parse(capability), capability);
  }
  for (const value of [
    { app: "habits" },
    { app: "habits", enabled: "yes" },
    { app: "taskies", enabled: true },
  ]) {
    assert.equal(taskiesCapabilitySchema.safeParse(value).success, false);
  }
});

test("an encrypted record holds only its key id and its sealed content", () => {
  const change = { kind: "completions", id: "slot-1", base: 4, updatedAt: 100 };
  const parse = (data) =>
    syncRequestSchema.safeParse({ cursor: 0, push: [{ ...change, data }] }).success;
  assert(parse({ kid: "key", sealed: "text" }));
  assert.equal(parse({ kid: "key" }), false);
  assert.equal(parse({ kid: "key", sealed: "" }), false);
  assert.equal(parse({ kid: "key", sealed: "text", day: "2026-02-03" }), false);
});
