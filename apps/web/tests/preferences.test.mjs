import assert from "node:assert/strict";
import test from "node:test";

const { defaults, localDay, preferences } = await import(
  new URL("../src/habits/preferences.ts", import.meta.url)
);

test("day boundaries use local time and cross months and leap years", () => {
  const early = new Date(2024, 2, 1, 2, 59);
  const change = new Date(2024, 2, 1, 3, 0);
  assert.equal(localDay(early, 3).getDate(), 29);
  assert.equal(localDay(change, 3).getDate(), 1);
  assert.equal(localDay(early, 0).getDate(), 1);
  assert.equal(early.getDate(), 1);
});

test("unknown preferences cannot override valid choices or supply CSS values", () => {
  let value = "{";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => value },
  });
  assert.deepEqual(preferences(), defaults);
  value = JSON.stringify({
    accent: "constructor",
    dayEnd: -1,
    theme: "Dark",
    density: "Tiny",
    review: "yes",
    weeks: 53,
  });
  assert.deepEqual(preferences(), { ...defaults, theme: "Dark", weeks: 53 });
  value = JSON.stringify({ accent: "Ocean", dayEnd: 3, review: true, weekStart: "Sunday" });
  assert.deepEqual(preferences(), {
    ...defaults,
    accent: "Ocean",
    dayEnd: 3,
    review: true,
    weekStart: "Sunday",
  });
});
