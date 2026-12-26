// Run only on the fresh, disposable database provisioned by CI.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";

const token = process.env.HABITS_TEST_SETUP;
assert(token, "A fresh test instance and its setup token are required.");
const address = "http://localhost:3000";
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
  /** The device token of each password sign-in in this browser. */
  const devices = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/opaque/login/start")) devices.push(request.postDataJSON().device);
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
    await page.getByRole("banner").getByRole("button", { name: "Sign Out" }).click();
    await button("Sign In").waitFor();
    assert.equal(await page.getByText("Exercise", { exact: true }).count(), 0);
    assert.deepEqual(await page.evaluate(() => Object.entries(sessionStorage)), []);
    assert.equal(
      await page.evaluate(() => localStorage.getItem("habits.local")),
      "private-local-profile"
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
  await due.getByText("Exercise", { exact: true }).click();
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
  await page.getByRole("heading", { name: "By Month", exact: true }).waitFor();
  const planner = page.getByRole("group", { name: /^\d{4}, Exercise$/ });
  await planner.getByRole("button", { name: /, Done$/ }).waitFor();
  await button("Calendar").click();
  await button("Correct Exercise").click();
  await button("Undo Last For Exercise").waitFor();

  // Another device removes the completion. Returning to this tab should show it.
  let phone = await (await browser.newContext()).newPage();
  await phone.goto(`${address}/calendar`);
  await phone.locator('input[name="username"]').fill("test_admin");
  await phone.locator('input[name="password"]').fill(password);
  await phone.getByRole("button", { name: "Sign In", exact: true }).click();
  await phone.getByRole("button", { name: "Correct Exercise", exact: true }).click();
  const undo = phone.getByRole("button", { name: "Undo Last For Exercise", exact: true });
  await undo.click();
  await undo.waitFor({ state: "detached" });
  const wake = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await wake();
  await button("Undo Last For Exercise").waitFor({ state: "detached" });

  // Losing the connection must keep the session and offer a way back.
  await context.setOffline(true);
  await wake();
  await button("Add Completion For Exercise").click();
  await page.getByRole("alert").getByText("Could not confirm the save.").waitFor();
  await button("Try Again").click();
  await page.getByRole("alert").getByText("Unable to load your habits.").waitFor();
  await context.setOffline(false);
  await button("Try Again").click();
  await button("Add Completion For Exercise").click();
  await button("Undo Last For Exercise").waitFor();
  await button("Close").click();

  const dialog = page.getByRole("dialog");
  const step = (name) => dialog.getByRole("button", { name, exact: true });
  // An unconfirmed save must reload from inside the editor without losing the draft.
  await button("Tracker").click();
  await button("New Habit").click();
  const draft = dialog.getByLabel("Name", { exact: true });
  await draft.fill("Read With A Reconnection");
  await context.setOffline(true);
  await step("Create Habit").click();
  await dialog.getByRole("alert").getByText("Could not confirm the save.").waitFor();
  await step("Try Again").click();
  await dialog.getByRole("alert").getByText("Unable to load your habits.").waitFor();
  await context.setOffline(false);
  await step("Try Again").click();
  await step("Create Habit").waitFor();
  assert.equal(await draft.inputValue(), "Read With A Reconnection");
  await step("Create Habit").click();
  await dialog.waitFor({ state: "detached" });
  await due.getByText("Read With A Reconnection", { exact: true }).waitFor();

  // The new account opens automatically and pushes envelopes in the default setting.
  const sent = [];
  let session;
  context.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/sync") {
      sent.push(request.postDataJSON());
      session = request.headers().authorization;
    }
  });
  async function settings() {
    await button("Account Menu").click();
    await button("Settings").click();
  }
  async function tool(expected) {
    assert(session, "The connector needs the signed-in test session");
    const response = await context.request.post(`${address}/api/v1/mcp`, {
      headers: { authorization: session },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_habits", arguments: { query: "Exercise" } },
      },
    });
    assert(response.ok());
    const body = await response.json();
    if (expected) assert.match(body.result.content[0].text, /Exercise/);
    else assert.equal(body.error.message, "This account cannot be opened by the server.");
  }
  await button("Mark Done Read With A Reconnection").click();
  await button("Done, Undo Read With A Reconnection").waitFor();
  assert(sent.some(({ push }) => push.length > 0));
  for (const { push } of sent) {
    for (const change of push) {
      if (change.data) assert.deepEqual(Object.keys(change.data).sort(), ["kid", "sealed"]);
    }
  }
  await tool(true);
  await settings();
  await page.getByText("The server can open my data", { exact: true }).waitFor();
  assert.equal(await button("Use My Password").count(), 0);

  async function privatize() {
    await button("Only My Devices Can Open It").click();
    await field("password").fill(password);
    await dialog.getByLabel("Unlock With My Sign-In Password").uncheck();
    await step("Continue").click();
    const output = dialog.getByRole("status", { name: "Recovery Key" });
    await output.getByText(/-/).waitFor();
    const recovery = await output.textContent();
    assert(await step("Only My Devices Can Open It").isDisabled());
    await dialog.getByLabel("I Saved My Recovery Key").check();
    await step("Only My Devices Can Open It").click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText("Only my devices can open it", { exact: true }).waitFor();
    assert(recovery);
    return recovery;
  }
  const recovery = await privatize();
  await tool(false);

  // The same browser remains unlocked on reload. Another browser needs its own slot.
  await page.reload();
  await page.getByText("Only my devices can open it", { exact: true }).waitFor();
  await phone.reload();
  await phone.getByRole("heading", { name: "Unlock Habits" }).waitFor();
  const recoveryField = phone.getByLabel("Recovery Key", { exact: true });
  await recoveryField.fill(recovery);
  await phone.getByRole("button", { name: "Unlock", exact: true }).click();
  await phone.getByRole("button", { name: "Correct Exercise", exact: true }).waitFor();

  // The sign-in form opened while a peer was unlocked. Its key must end with the last tab.
  const waiting = await phone.context().newPage();
  await waiting.goto(`${address}/calendar`);
  await waiting.getByRole("button", { name: "Sign In", exact: true }).waitFor();
  await phone.getByRole("button", { name: "Correct Exercise", exact: true }).waitFor();
  await phone.close();
  phone = waiting;
  await phone.locator('input[name="username"]').fill("test_admin");
  await phone.locator('input[name="password"]').fill(password);
  await phone.getByRole("button", { name: "Sign In", exact: true }).click();
  await phone.getByRole("heading", { name: "Unlock Habits" }).waitFor();
  assert.equal(await phone.getByText("Exercise", { exact: true }).count(), 0);
  await phone.getByLabel("Recovery Key", { exact: true }).fill(recovery);
  await phone.getByRole("button", { name: "Unlock", exact: true }).click();
  await phone.getByRole("button", { name: "Correct Exercise", exact: true }).waitFor();

  // A known device refuses an omitted vault and never sends sync to that server.
  const vaultUrl = "**/api/auth/vault";
  const missing = (route) =>
    route.fulfill({
      status: 404,
      json: { error: "No vault", code: "VAULT_MISSING" },
    });
  await page.route(vaultUrl, missing);
  const pullsBefore = sent.length;
  await page.reload();
  await page
    .getByText("The account’s key no longer matches this device. No changes were sent.")
    .waitFor();
  assert.equal(sent.length, pullsBefore);
  await page.unroute(vaultUrl, missing);
  await button("Retry Sync").click();
  await button("The Server Can Open My Data").click();
  await page.getByText("The server can open my data", { exact: true }).waitFor();
  await tool(true);
  await phone.reload();
  await phone.getByRole("button", { name: "Correct Exercise", exact: true }).waitFor();

  // This browser last saw server access and misses the switch to device-only access.
  const locked = phone;
  const lockedButton = (name) => locked.getByRole("button", { name, exact: true });
  await lockedButton("Account Menu").click();
  await locked.getByRole("banner").getByRole("button", { name: "Sign Out" }).click();
  await lockedButton("Sign In").waitFor();
  await privatize();

  // A locked browser must confirm the deletion and reauthenticate before a reset.
  await locked.goto(address);
  await locked.locator('input[name="username"]').fill("test_admin");
  await locked.locator('input[name="password"]').fill(password);
  await lockedButton("Sign In").click();
  await lockedButton("Start Over").click();
  await locked
    .getByText("Starting over permanently deletes this account’s habits and check-ins.")
    .waitFor();
  await lockedButton("Cancel").click();
  await lockedButton("Start Over").click();
  const resetPassword = locked.getByLabel("Password", { exact: true });
  await resetPassword.fill(randomBytes(32).toString("base64url"));
  await lockedButton("Delete My Habits And Start Over").click();
  await locked.getByRole("alert").waitFor();
  await resetPassword.fill(password);
  await lockedButton("Delete My Habits And Start Over").click();
  await lockedButton("New Habit").waitFor();
  assert.equal(await locked.getByText("Exercise", { exact: true }).count(), 0);
  await lockedButton("New Habit").click();
  await locked.getByLabel("Name", { exact: true }).fill("Private cross-tab habit");
  await lockedButton("Create Habit").click();
  await locked.getByRole("dialog").waitFor({ state: "detached" });

  // Existing devices acknowledge the reset before opening the new vault.
  await page.reload();
  await page.getByRole("heading", { name: "Account Started Over" }).waitFor();
  await button("Open Account").click();
  await button("New Habit").waitFor();

  // A fresh tab does not end this tab's session. Signing out there clears this tab too.
  await page.goto(address);
  await due.getByText("Private cross-tab habit", { exact: true }).waitFor();
  const peer = await context.newPage();
  await peer.goto(address);
  const peerButton = (name) => peer.getByRole("button", { name, exact: true });
  await peerButton("Sign In").waitFor();
  await due.getByText("Private cross-tab habit", { exact: true }).waitFor();
  await peer.locator('input[name="username"]').fill("test_admin");
  await peer.locator('input[name="password"]').fill(password);
  await peerButton("Sign In").click();
  await peer
    .getByRole("region", { name: "Due Today", exact: true })
    .getByText("Private cross-tab habit", { exact: true })
    .waitFor();
  await page.route("**/api/**", (route) => route.abort());
  await peerButton("Account Menu").click();
  await peer.getByRole("banner").getByRole("button", { name: "Sign Out" }).click();
  await button("Sign In").waitFor();
  assert.equal(await page.getByText("Private cross-tab habit", { exact: true }).count(), 0);
  assert.deepEqual(await page.evaluate(() => Object.entries(sessionStorage)), []);
  assert.deepEqual(errors, []);
  console.log(
    "Hosted setup, sync, reconnect, encrypted access changes, kept browser key, deceptive vault response, tools, account reset, and cross-tab sign-out passed."
  );
} finally {
  await browser.close();
}
