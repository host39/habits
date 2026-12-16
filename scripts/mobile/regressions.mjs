import assert from "node:assert/strict";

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

async function checkBestStreak(page) {
  const progress = page.getByRole("region", { name: "Progress", exact: true });
  const label = progress.getByText("Best Streak", { exact: true });
  await label.waitFor();
  const value = label.locator("..").locator("strong");
  assert.equal(await value.textContent(), "3 Days", "Expected the historical best streak on Home");
}

async function checkKeyboard(page) {
  const due = page.getByRole("region", { name: "Due Today", exact: true });
  const button = (state) => due.getByRole("button", { name: `${state} ${name}`, exact: true });
  await button("Mark Done, 0 Of 2").focus();
  await page.keyboard.press("Enter");
  await button("Mark Done, 1 Of 2").and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await button("Done, Undo").waitFor();
}

async function checkCalendar(page) {
  await page.getByRole("navigation").getByRole("button", { name: "Calendar", exact: true }).tap();
  const day = days.at(-1);
  const calendar = page.getByRole("heading", { level: 1, name: "Calendar", exact: true });
  const date = page.getByLabel("Select Date", { exact: true });
  await calendar.waitFor();
  const cell = page
    .getByRole("group", { name: /^Activity By Day/ })
    .getByRole("button")
    .and(page.locator(`[data-date="${day}"]`));
  await cell.tap();
  await cell.and(page.getByRole("button", { pressed: true })).waitFor();
  assert.equal(await date.inputValue(), day, "Expected the tapped Calendar date");
  await page
    .getByRole("button")
    .filter({ has: page.getByText(name, { exact: true }) })
    .tap();
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).tap();
  await calendar.waitFor();
  assert.equal(await date.inputValue(), day, "Expected Back to retain the selected Calendar date");
}

export async function checkRegressions(page) {
  await seed(page);
  await checkBestStreak(page);
  await checkKeyboard(page);
  await checkCalendar(page);
}
