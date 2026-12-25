import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function button(scope, name) {
  return scope.getByRole("button", { name, exact: true });
}

async function home(page) {
  await button(page.getByRole("navigation"), "Today").click();
  const due = page.getByRole("region", { name: "Due Today", exact: true });
  await due.waitFor();
  return due;
}

async function checkEmpty(page) {
  const due = await home(page);
  assert.ok(
    await due.getByText("No Habits Yet", { exact: true }).isVisible(),
    "Expected a fresh profile without active habits"
  );

  await button(page, "Account Menu").click();
  await button(page, "Settings").click();
  const data = page.getByRole("region", { name: "Data And Export", exact: true });
  await button(data, "Open Archived").click();
  const archived = page.getByRole("region", { name: "Archived Habits", exact: true });
  await archived.waitFor();
  assert.ok(
    await archived.getByText("No Archived Habits", { exact: true }).isVisible(),
    "Expected a fresh profile without archived habits"
  );
  return home(page);
}

/** The four figures of the open habit on a phone. */
export async function checkStatistics(page, expected) {
  const stats = page.getByRole("region", { name: "Habit Statistics", exact: true });
  for (const [label, value] of expected) {
    const figure = stats
      .locator(".stat")
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator("strong");
    await figure.waitFor();
    assert.equal(await figure.textContent(), value, label);
  }
}

async function checkDetails(page, due, { name, day }) {
  await button(due, `Done, Undo ${name}`).waitFor();
  await due.getByText(name, { exact: true }).click();
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  await checkStatistics(page, [
    ["Streak", "1"],
    ["Best", "1"],
    ["Total", "1"],
    [day.slice(0, 4), "100%"],
  ]);

  const planner = page.getByRole("group", { name: `Last Three Months, ${name}`, exact: true });
  await planner
    .getByRole("button", { name: /, Done$/ })
    .and(page.locator(`[data-date="${day}"]`))
    .click();
  await button(page, `Undo Last For ${name}`).waitFor();
  await button(page, "Close").click();
}

export async function recordHabit(page) {
  const due = await checkEmpty(page);
  const name = `Exercise ${randomUUID()}`;
  await button(page, "New Habit").click();
  const form = page.getByRole("dialog", { name: "New Habit", exact: true });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await button(form, "Every Day").click();
  const day = await form.getByLabel("Start Date", { exact: true }).inputValue();
  assert.match(day, /^\d{4}-\d{2}-\d{2}$/, "Expected the default start date");
  await button(form, "Create Habit").click();
  await form.waitFor({ state: "hidden" });

  await button(due, `Mark Done ${name}`).click();
  const today = page
    .getByRole("button", { name: /^[A-Z] \d{1,2}$/ })
    .and(page.locator('.week-strip [aria-current="date"]'));
  assert.equal(await today.getAttribute("aria-label"), await today.textContent());
  assert.match(await today.getAttribute("aria-description"), /^[A-Za-z]+, [A-Za-z]+ \d{1,2}$/);
  await today.click();
  await button(page, `Undo Last For ${name}`).waitFor();
  await button(page, "Close").click();
  const exercise = { name, day };
  await checkDetails(page, due, exercise);
  return exercise;
}

export async function verifyHabit(page, recorded) {
  const due = await home(page);
  await checkDetails(page, due, recorded);
}
