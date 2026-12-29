import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const habit = {
  id: "read",
  name: "Read",
  group: "Mind",
  archived: false,
  // Sync clients can store a two-day interval as a custom cadence.
  schedules: [
    {
      starts: "2026-06-01",
      cadence: "custom",
      interval: 2,
      days: [],
      target: 1,
      perDay: 1,
      rule: "FREQ=DAILY;INTERVAL=2",
    },
  ],
  completions: [],
};

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}
function saved(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem("habits.local")));
}

async function checkPastWeeks(page) {
  await button(page, "Previous Weeks").click();
  const row = page.getByRole("group", { name: /^Read, / });
  const stop = row.locator('button[tabindex="0"]');
  assert.equal(await stop.count(), 1, "Past weeks need one tab stop per row");
  await stop.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await button(page, "Add Completion For Read").waitFor();
  await button(page, "Close").click();
}

async function checkRename(page) {
  await page.getByRole("region", { name: "Tracker" }).getByText("Read", { exact: true }).click();
  await button(page, "Edit Habit").click();
  await page.getByLabel("Name", { exact: true }).fill("Read More");
  await button(page, "Save Changes").click();
  await page.getByRole("heading", { level: 1, name: "Read More", exact: true }).waitFor();
  const [renamed] = await saved(page);
  assert.deepEqual(renamed.schedules, habit.schedules, "A new name must not restart the schedule");
}

/** The new order shows one render after the pointer event. */
async function waitForOrder(names, expected) {
  for (const [index, name] of expected.entries())
    await names.nth(index).filter({ hasText: name }).waitFor({ timeout: 5000 });
}

async function checkDrag(page) {
  await button(page, "Account Menu").click();
  await button(page, "Settings").click();
  const names = page.locator(".home-section > span");
  const [first, ...rest] = await names.allTextContents();
  async function drag(from, to, settle) {
    const grips = page.locator(".grip");
    await grips.last().scrollIntoViewIfNeeded();
    const start = await grips.nth(from).boundingBox();
    const end = await grips.nth(to).boundingBox();
    const middle = start.x + start.width / 2;
    await page.mouse.move(middle, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(middle, end.y + end.height / 2, { steps: 20 });
    await settle?.();
    await page.mouse.up();
  }
  const reordered = [...rest.slice(0, 4), first, ...rest.slice(4)];
  const preferences = () => page.evaluate(() => localStorage.getItem("habits.preferences"));
  const before = await preferences();
  await drag(0, 4, async () => {
    await waitForOrder(names, reordered);
    assert.equal(await preferences(), before);
    await page.keyboard.press("Escape");
  });
  await waitForOrder(names, [first, ...rest]);
  assert.equal(await preferences(), before);
  await drag(0, 4);
  await waitForOrder(names, reordered);
  assert.notEqual(await preferences(), before);
  await drag(4, 0);
  await waitForOrder(names, [first, ...rest]);
}

async function checkRecovery(page, address) {
  // Navigation state the calendar cannot show stands in for any rendering error.
  await page.evaluate(() => {
    history.replaceState({ usr: { day: "!" }, key: "broken", idx: 0 }, "", "/calendar");
  });
  await page.reload();
  await button(page, "Go Home").click({ timeout: 5000 });
  await page.getByRole("region", { name: "Due Today", exact: true }).waitFor();
  assert.equal(page.url(), address);
}

async function checkOlderProfile(page) {
  const original = JSON.stringify([habit, { ...habit, id: "older id" }]);
  await page.evaluate((raw) => localStorage.setItem("habits.local", raw), original);
  await page.reload();
  await page.getByRole("alert").filter({ hasText: "Changes are disabled" }).waitFor();
  const download = page.waitForEvent("download");
  await button(page, "Download Saved Data").click();
  const file = await download;
  assert.equal(await readFile(await file.path(), "utf8"), original);
  assert.equal(await page.evaluate(() => localStorage.getItem("habits.local")), original);
}

export async function checkDesktop(page, address) {
  await page.clock.setFixedTime(new Date(2026, 6, 15, 12));
  await page.goto(address);
  await page.evaluate(
    (value) => localStorage.setItem("habits.local", value),
    JSON.stringify([habit])
  );
  await page.reload();
  await checkPastWeeks(page);
  await checkRename(page);
  await checkDrag(page);
  await checkRecovery(page, address);
  await checkOlderProfile(page);
}
