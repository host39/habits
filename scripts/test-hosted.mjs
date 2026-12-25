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
  /** How far the vault of each account has come, as this browser remembers it. */
  const versions = () =>
    page.evaluate(() =>
      Object.entries(localStorage).filter(([key]) => key.startsWith("habits.vault."))
    );
  async function leave(kept = []) {
    await button("Account Menu").click();
    await page.getByRole("banner").getByRole("button", { name: "Sign Out" }).click();
    await button("Sign In").waitFor();
    assert.equal(await page.getByText("Exercise", { exact: true }).count(), 0);
    assert.deepEqual(
      await page.evaluate(() => [
        ...Object.entries(localStorage)
          .filter(([key]) => key !== "habits.device.test_admin")
          .sort(),
        ...Object.entries(sessionStorage),
      ]),
      [["habits.local", "private-local-profile"], ...kept]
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
  const phone = await (await browser.newContext()).newPage();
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

  // Encryption: a recovery key first, then nothing readable leaves the browser.
  const sent = [];
  context.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/")) sent.push(request.postData());
  });
  async function settings() {
    await button("Account Menu").click();
    await button("Settings").click();
  }
  /** Goes through the two steps that make a new key, and returns its recovery key. */
  async function makeKey(action) {
    await field("password").fill(password);
    await step("Continue").click();
    const output = dialog.getByRole("status", { name: "Recovery Key" });
    await output.getByText(/-/).waitFor();
    assert(await step(action).isDisabled());
    const recovery = await output.textContent();
    await dialog.getByLabel("I Saved My Recovery Key").check();
    await step(action).click();
    await dialog.waitFor({ state: "detached" });
    return recovery;
  }
  await settings();
  await button("Turn On").click();
  const old = await makeKey("Turn On Encryption");
  await button("Turn Off").waitFor();
  await page.getByText("Linked apps cannot read habits while encryption is on.").waitFor();
  assert(sent.some((body) => body.includes('"sealed"')));
  sent.length = 0;
  await button("Use My Password").waitFor({ state: "detached" });

  // A replaced key ends the old recovery key.
  await page
    .locator(".setting", { hasText: "Encryption Key" })
    .getByRole("button", { name: "Replace", exact: true })
    .click();
  const recovery = await makeKey("Replace Key");
  await button("Remove Sign-In Password").click();
  await button("Use My Password").waitFor();
  const epoch = await versions();
  assert.equal(epoch.length, 1);
  assert.match(epoch[0][1], /^[0-9]+$/);
  await leave(epoch);

  // Without the password, a sign-in shows nothing until the recovery key opens it.
  await credentials();
  await button("Sign In").click();
  const phrase = page.getByLabel("Recovery Key", { exact: true });
  await phrase.fill(old);
  await button("Unlock").click();
  await page.getByRole("alert").getByText("That recovery key is not right.").waitFor();
  await phrase.fill(recovery);
  await button("Unlock").click();
  await ready();
  await button("Calendar").click();
  await button("Correct Exercise").click();
  await button("Undo Last For Exercise").waitFor();
  await button("Close").click();

  // The first sign-in got a device token, and each later one sent it, also after signing out.
  assert.equal(devices[0], undefined);
  assert.equal(typeof devices[1], "string");
  assert.deepEqual(devices.slice(1), Array(3).fill(devices[1]));

  // A passkey unlocks another browser. Browsers bind it to a domain, which localhost is.
  const second = await browser.newContext();
  const other = await second.newPage();
  const devtools = await second.newCDPSession(other);
  await devtools.send("WebAuthn.enable");
  await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "usb",
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
  const press = (name) => other.getByRole("button", { name, exact: true }).click();
  async function signIn() {
    await other.goto(address);
    await other.locator('input[name="username"]').fill("test_admin");
    await other.locator('input[name="password"]').fill(password);
    await press("Sign In");
  }
  await signIn();
  await other.getByLabel("Recovery Key", { exact: true }).fill(recovery);
  await press("Unlock");
  await press("Account Menu");
  await press("Settings");
  await other
    .locator(".setting", { hasText: "Security Keys" })
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await other.locator('input[name="name"]').fill("Test Key");
  await other.getByRole("dialog").getByRole("button", { name: "Add Security Key" }).click();
  await other.getByRole("button", { name: "Remove Test Key" }).waitFor();
  await signIn();
  await press("Use A Security Key");
  await other.getByText("Exercise", { exact: true }).first().waitFor();

  // Only the browser that turned encryption off can continue without confirmation.
  for (const body of sent) assert.doesNotMatch(body ?? "", /Exercise|FREQ|schedules/);
  await settings();
  await button("Turn Off").click();
  await step("Turn Off Encryption").click();
  await dialog.waitFor({ state: "detached" });
  await button("Turn On").waitFor();
  const syncs = [];
  other.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/v1/sync")) syncs.push(request.method());
  });
  await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const prompt = other.getByRole("heading", { name: "Encryption Seems To Be Off" });
  await prompt.waitFor();
  await press("Sign Out");
  await other.getByRole("button", { name: "Sign In", exact: true }).waitFor();
  await signIn();
  await prompt.waitFor();
  assert.equal(await other.getByText("Exercise", { exact: true }).count(), 0);
  assert.deepEqual(syncs, []);
  await press("Continue Without Encryption");
  await other.getByText("Exercise", { exact: true }).first().waitFor();
  assert(syncs.length > 0);
  await press("Account Menu");
  await press("Settings");
  await other.getByRole("button", { name: "Turn On", exact: true }).waitFor();
  // Encryption ended here. The browser keeps that, so the vault from before cannot come back.
  const ended = await versions();
  assert.equal(ended.length, 1);
  assert.match(ended[0][1], /^-[0-9]+$/);
  await leave(ended);
  assert.deepEqual(errors, []);
  console.log(
    "Hosted setup, sign-out, sign-in, storage isolation, deep link, completion persistence, device refresh, reconnection and encryption passed."
  );
} finally {
  await browser.close();
}
