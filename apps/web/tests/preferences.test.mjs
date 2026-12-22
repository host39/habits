import assert from "node:assert/strict";
import test from "node:test";

const { defaults, localDay, moveSection, preferences, reached } = await import(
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
    range: 3,
    sections: defaults.sections.slice(1),
    morning: { on: "yes", time: "08:00" },
    atRisk: { on: true, time: "24:00" },
    review: { on: true, time: "18:00", day: 7 },
  });
  assert.deepEqual(preferences(), { ...defaults, theme: "Dark" });
  const valid = {
    accent: "Lake",
    dayEnd: 3,
    range: 8,
    weekStart: "Sunday",
    sections: moveSection(defaults.sections, 0, 2),
    morning: { on: true, time: "07:30" },
    review: { on: true, time: "18:00", day: 6 },
  };
  value = JSON.stringify(valid);
  assert.deepEqual(preferences(), { ...defaults, ...valid });
});

test("sections move one place and stay inside the list", () => {
  const { sections } = defaults;
  const ids = (list) => list.map(({ id }) => id);
  assert.deepEqual(ids(moveSection(sections, 0, 1)).slice(0, 2), ["tracker", "figures"]);
  assert.equal(moveSection(sections, 0, -1), sections);
  assert.equal(moveSection(sections, 0, sections.length), sections);
});

test("an alert shows for an hour from its time", () => {
  const at = (hour, minute) => reached("20:00", new Date(2026, 11, 22, hour, minute));
  assert.deepEqual([at(19, 59), at(20, 0), at(20, 59), at(21, 0)], [false, true, true, false]);
});
