// Run only on the fresh, disposable database provisioned by CI.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";

const token = process.env.HABITS_TEST_SETUP;
assert(token, "A fresh test instance and its setup token are required.");
const address = "http://127.0.0.1:3000";
const password = randomBytes(32).toString("base64url");
const executablePath = process.env.CHROME_EXECUTABLE;
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
try {
  const context = await browser.newContext();
  await context.addInitScript(() => localStorage.setItem("habits.local", "private-local-profile"));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== address) errors.push("external request");
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.locator(`input[name="${name}"]`);
  const ready = () => page.locator(".save-guard:enabled").waitFor();
  async function credentials() {
    await field("username").fill("test_admin");
    await field("password").fill(password);
  }
  async function leave() {
    await button("Account Menu").click();
    await page.getByText("Sign Out", { exact: true }).click();
    await button("Sign In").waitFor();
    assert.equal(await page.getByText("Exercise", { exact: true }).count(), 0);
    assert.deepEqual(
      await page.evaluate(() => [
        ...Object.entries(localStorage),
        ...Object.entries(sessionStorage),
      ]),
      [["habits.local", "private-local-profile"]]
    );
  }
  await page.goto(address);
  await button("Create Administrator").waitFor();
  await credentials();
  await field("displayName").fill("Test Admin");
  await field("setupToken").fill(token);
  await button("Create Administrator").click();
  await ready();
  await button("New Habit").click();
  await page.getByLabel("Name", { exact: true }).fill("Exercise");
  await button("Create Habit").click();
  await page.locator("dialog").waitFor({ state: "detached" });
  await button("Mark Done Exercise").click();
  await ready();
  const due = page.getByRole("region", { name: "Due Today", exact: true });
  await due
    .getByRole("button")
    .filter({ has: page.getByText("Exercise", { exact: true }) })
    .click();
  const detail = page.getByRole("heading", { level: 1, name: "Exercise", exact: true });
  await detail.waitFor();
  const link = new URL(page.url());
  assert.match(link.pathname, /^\/habits\/[a-zA-Z0-9._~-]+$/);
  assert.equal(link.search + link.hash, "");
  await leave();

  // Opening a saved link while signed out should resume on that habit after sign-in.
  await page.goto(link.href);
  await credentials();
  await button("Sign In").click();
  await ready();
  await detail.waitFor();
  assert.equal(page.url(), link.href);
  await page.getByRole("heading", { name: "Completions By Month", exact: true }).waitFor();
  const daily = page.getByRole("group", { name: /^Activity By Day/ });
  await daily.getByRole("button", { name: /, 1 Completion, 1 Of 1 Scheduled Done$/ }).waitFor();
  await button("Calendar").click();
  await button("Undo Last For Exercise").waitFor();
  await leave();
  assert.deepEqual(errors, []);
  console.log(
    "Hosted setup, sign-out, sign-in, storage isolation, deep link and completion persistence passed."
  );
} finally {
  await browser.close();
}
