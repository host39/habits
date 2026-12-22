import assert from "node:assert/strict";
import { checkStatistics } from "#mobile/scenario";

const name = "Drink Water";
const days = ["2026-06-06", "2026-06-07", "2026-06-08"];

async function seed(page) {
  const noon = await page.evaluate(() => new Date(2026, 5, 10, 12).toISOString());
  await page.clock.setFixedTime(noon);
  await page.evaluate(
    ({ name, days }) => {
      const key = "habits.local";
      if (localStorage.getItem(key) !== null)
        throw new Error("Regression checks require a fresh browser profile");
      localStorage.setItem(
        key,
        JSON.stringify([
          {
            id: "water",
            name,
            group: "Health",
            archived: false,
            schedules: [
              {
                starts: days[0],
                cadence: "daily",
                days: [],
                target: 1,
                perDay: 2,
                rule: "FREQ=DAILY",
              },
            ],
            completions: days.flatMap((day) =>
              [9, 10].map((hour) => ({
                id: `${day}-${hour}`,
                day,
                recordedAt: `${day}T${String(hour).padStart(2, "0")}:00:00Z`,
              }))
            ),
          },
        ])
      );
    },
    { name, days }
  );
  await page.reload();
}

async function checkKeyboard(page) {
  const due = page.getByRole("region", { name: "Due Today", exact: true });
  const button = (label) => due.getByRole("button", { name: `${label} ${name}`, exact: true });
  const add = button("Add One");
  await button("Mark Done, 0 Of 2").waitFor();
  await add.focus();
  await page.keyboard.press("Enter");
  await button("Mark Done, 1 Of 2").waitFor();
  await add.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await button("Done, Undo").waitFor();
}

async function checkCalendar(page) {
  await page.getByRole("navigation").getByRole("button", { name: "Calendar", exact: true }).tap();
  const calendar = page.getByRole("heading", { level: 1, name: "Year Planner", exact: true });
  await calendar.waitFor();
  const chip = page.getByRole("button", { name, exact: true });
  await chip.tap();
  await chip.and(page.getByRole("button", { pressed: true })).waitFor();

  const planner = page.getByRole("group", { name: `2026, ${name}`, exact: true });
  const day = planner.locator(`[data-date="${days.at(-1)}"]`);
  const button = (label) =>
    page.getByRole("dialog").getByRole("button", { name: label, exact: true });
  assert.equal(await day.getAttribute("aria-label"), "Jun 8, Done, 2 Of 2");
  await day.tap();
  await page.getByRole("button", { name: "Monday, Jun 8 Done, 2 Of 2", exact: true }).tap();
  await button(`Undo Last For ${name}`).tap();
  await planner.getByRole("button", { name: "Jun 8, Partly Done, 1 Of 2" }).waitFor({
    state: "attached",
  });
  await button(`Add Completion For ${name}`).tap();
  await page.getByRole("dialog").getByText(name, { exact: true }).tap();

  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  await checkStatistics(page, [
    ["Streak", "1"],
    ["Best", "3"],
    ["Total", "8"],
    ["2026", "80%"],
  ]);
  await page.getByRole("button", { name: "Back", exact: true }).tap();
  await calendar.waitFor();
  await chip.and(page.getByRole("button", { pressed: true })).waitFor();
}

export async function checkRegressions(page) {
  await seed(page);
  await checkKeyboard(page);
  await checkCalendar(page);
}
