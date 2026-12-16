import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

function button(scope, name) {
  return scope.getByRole("button", { name, exact: true });
}

async function home(page) {
  await page
    .getByRole("navigation")
    .getByRole("button", { name: /^(Home|Today)$/ })
    .click();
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

  const account = button(page, "Account Menu");
  if (await account.isVisible()) await account.click();
  await button(page, "Settings").click();
  const data = page.getByRole("region", { name: "Data And Export", exact: true });
  await button(data, "View").click();
  const archived = page.getByRole("region", { name: "Archived Habits", exact: true });
  await archived.waitFor();
  assert.ok(
    await archived.getByText("No Archived Habits", { exact: true }).isVisible(),
    "Expected a fresh profile without archived habits"
  );
  return home(page);
}

async function checkDetails(page, due, { name, day }) {
  await button(due, `Done, Undo ${name}`).waitFor();
  await due
    .getByRole("button")
    .filter({ has: page.getByText(name, { exact: true }) })
    .click();
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();

  const stats = page.getByRole("region", { name: "Habit Statistics", exact: true });
  const daysLeft = 7 - ((new Date(day).getUTCDay() + 6) % 7);
  for (const [label, expected] of [
    ["This Week", `1 Of ${daysLeft}`],
    ["Current Streak", "1 Day"],
    ["Best Streak", "1 Day"],
    ["Total", "1"],
  ]) {
    const value = stats
      .locator(".stat")
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator("strong");
    await value.waitFor();
    assert.equal((await value.textContent()).replace(/\s+/g, " ").trim(), expected, label);
  }

  const activity = page.getByRole("group", { name: /^Activity By Day/ });
  const completed = activity
    .getByRole("button", { name: /, 1 Completion, 1 Of 1 Scheduled Done$/ })
    .and(page.locator(`[data-date="${day}"]`));
  await completed.click();
  await button(page, `Undo Last For ${name}`).waitFor();

  const totals = page.getByText("Completion Totals", { exact: true });
  if (await totals.isVisible()) {
    await page.getByText("100% Success", { exact: true }).waitFor();
    await totals.click();
    await page
      .locator("details .pair")
      .filter({ has: page.getByText("Week", { exact: true }) })
      .getByText("1 Completion · 100%", { exact: true })
      .waitFor();
  } else {
    await page.getByText("This Year · 1 Completion · 100% Success", { exact: true }).waitFor();
  }
}

export async function recordHabit(page) {
  const due = await checkEmpty(page);
  const name = `Exercise ${randomUUID()}`;
  await button(page, "New Habit").click();
  const form = page.getByRole("dialog", { name: "New Habit", exact: true });
  await form.getByLabel("Name", { exact: true }).fill(name);
  await button(form, "Daily").click();
  const options = button(form, "More Options");
  if (await options.isVisible()) await options.click();
  const day = await form.getByLabel("Starts", { exact: true }).inputValue();
  assert.match(day, /^\d{4}-\d{2}-\d{2}$/, "Expected the default start date");
  await button(form, "Create Habit").click();
  await form.waitFor({ state: "hidden" });

  await button(due, `Mark Done ${name}`).click();
  const exercise = { name, day };
  await checkDetails(page, due, exercise);
  return exercise;
}

export async function verifyHabit(page, recorded) {
  const due = await home(page);
  await checkDetails(page, due, recorded);
}
