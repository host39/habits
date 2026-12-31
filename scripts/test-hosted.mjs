// Run only on the fresh, disposable database provisioned by CI.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { get } from "node:http";
import { chromium } from "playwright-core";
import { connect } from "#connector";

const token = process.env.HABITS_TEST_SETUP;
assert(token, "A fresh test instance and its setup token are required.");
const address = "http://localhost:3000";
const password = randomBytes(32).toString("base64url");
const executablePath = process.env.CHROME_EXECUTABLE;

function bearer(page) {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem("habits.session")).token);
}

// Restore replaces the server at the same address. Neither probe can reuse the old socket.
function sessionStatus(session) {
  return new Promise((resolve, reject) => {
    const options = {
      agent: false,
      headers: { Authorization: `Bearer ${session}` },
      signal: AbortSignal.timeout(10_000),
    };
    get(`${address}/api/auth/me`, options, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject);
  });
}

async function enrollAccount(browser, enrollment, newPassword) {
  assert(typeof enrollment === "string" && /^[A-Za-z0-9_-]+$/.test(enrollment));
  const page = await browser.newPage();
  assert.equal((await page.context().cookies()).length, 0);
  try {
    await page.goto(`${address}/auth/enroll#${enrollment}`);
  } catch {
    throw new Error("Could not open the administrator enrollment page.");
  }
  await page.getByRole("heading", { name: "Choose a New Password" }).waitFor();
  assert.equal(new URL(page.url()).hash.length, 0, "The enrollment fragment must be removed.");
  await page.getByLabel("New Password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm New Password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Set Password", exact: true }).click();
  await page.getByRole("heading", { name: "Password Updated" }).waitFor();
  assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage)), []);
  return page;
}

async function administratorEnrollment(browser) {
  const username = "enrollment_user";
  const original = randomBytes(32).toString("base64url");
  const replacement = randomBytes(32).toString("base64url");
  const admin = await browser.newPage();
  const signIn = async (page, name, secret, destination) => {
    await page.goto(destination);
    await page.locator('input[name="username"]').fill(name);
    await page.locator('input[name="password"]').fill(secret);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.locator(".save-guard:enabled").waitFor();
  };
  await signIn(admin, "test_admin", password, address);
  const administrator = await bearer(admin);
  const provider = (path, access, init = {}) =>
    fetch(`${address}/api${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      redirect: "error",
    });
  const invitation = await provider("/admin/users/invite", administrator, {
    method: "POST",
    body: JSON.stringify({ username, displayName: "Enrollment User", role: "user" }),
  });
  assert.equal(invitation.status, 201, "The administrator can invite a disposable user.");
  const { data: invited } = await invitation.json();
  const owner = await enrollAccount(browser, invited.enrollment, original);
  await signIn(owner, username, original, address);
  const oldSession = await bearer(owner);
  const habit = "Walk after lunch";
  await owner.getByRole("button", { name: "New Habit", exact: true }).click();
  await owner.getByLabel("Name", { exact: true }).fill(habit);
  await owner.getByRole("button", { name: "Create Habit", exact: true }).click();
  await owner.getByRole("dialog").waitFor({ state: "detached" });
  await owner.getByRole("button", { name: `Mark Done ${habit}`, exact: true }).click();
  await owner.locator(".save-guard:enabled").waitFor();
  await owner.getByRole("button", { name: `Done, Undo ${habit}`, exact: true }).waitFor();
  await owner
    .getByRole("region", { name: "Due Today", exact: true })
    .getByText(habit, { exact: true })
    .click();
  await owner.getByRole("heading", { level: 1, name: habit, exact: true }).waitFor();
  const habitUrl = new URL(owner.url());
  assert.match(habitUrl.pathname, /^\/habits\/[a-zA-Z0-9._~-]+$/);
  assert.equal((await provider("/auth/me", oldSession)).status, 200);

  const reset = await provider(
    `/admin/users/${encodeURIComponent(invited.user.id)}/enroll`,
    administrator,
    { method: "POST" }
  );
  assert.equal(reset.status, 200, "The administrator can issue a replacement enrollment.");
  const { data: issued } = await reset.json();
  assert.equal(issued.user.id, invited.user.id);
  assert.equal(issued.contentNeedsKey, false);
  assert.equal(
    (await provider("/auth/me", oldSession)).status,
    401,
    "Issuing enrollment revokes the earlier session."
  );

  const recovered = await enrollAccount(browser, issued.enrollment, replacement);
  await signIn(recovered, username, replacement, habitUrl.href);
  async function checkHistory(page) {
    assert.equal(page.url(), habitUrl.href);
    await page.getByRole("heading", { level: 1, name: habit, exact: true }).waitFor();
    await page
      .getByRole("group", { name: /^\d{4}, Walk after lunch$/ })
      .getByRole("button", { name: /, Done$/ })
      .waitFor();
  }
  await checkHistory(recovered);
  const session = await bearer(recovered);
  await Promise.all([admin.close(), owner.close(), recovered.close()]);

  if (process.argv.includes("--restore")) {
    assert.equal(await sessionStatus(session), 200);
    execFileSync("bash", ["scripts/test-restore.sh"], { stdio: "inherit" });
    assert.equal(await sessionStatus(session), 401);

    // A new context has neither a device key nor a local copy of the synced records.
    const restored = await browser.newPage();
    await signIn(restored, username, replacement, habitUrl.href);
    await checkHistory(restored);
    await restored.close();
    console.log("Restored habit and completion history verified after session cleanup.");
  }
}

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
    assert.equal(await page.getByText("Forgot password?", { exact: true }).count(), 0);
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

  await page.goto(`${address}/auth/recover`);
  await page.getByRole("heading", { name: "Recovery Unavailable", exact: true }).waitFor();
  assert.equal(await button("Send Recovery Email").count(), 0);
  await page.getByRole("link", { name: "Back to Sign In", exact: true }).press("Enter");
  await page.waitForURL(new URL("/", address).href);
  await button("Sign In").waitFor();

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
  context.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/sync") {
      sent.push(request.postDataJSON());
    }
  });
  async function settings() {
    await button("Account Menu").click();
    await button("Settings").click();
  }
  await button("Mark Done Read With A Reconnection").click();
  await button("Done, Undo Read With A Reconnection").waitFor();
  assert(sent.some(({ push }) => push.length > 0));
  for (const { push } of sent) {
    for (const change of push) {
      if (change.data) assert.deepEqual(Object.keys(change.data).sort(), ["kid", "sealed"]);
    }
  }
  const connector = await connect(browser, address, password);
  await settings();
  await page
    .getByText(
      "Your data is encrypted and the server can open it, so signing in is all you need on a new device.",
      { exact: true }
    )
    .waitFor();
  assert.equal(await button("Use My Password").count(), 0);

  async function privatize() {
    await page.getByRole("switch", { name: "Enable End-to-End Encryption" }).click();
    await field("password").fill(password);
    await dialog.getByLabel("Unlock With My Sign-In Password").uncheck();
    await step("Continue").click();
    const output = dialog.getByRole("status", { name: "Recovery Key" });
    await output.getByText(/-/).waitFor();
    const recovery = await output.textContent();
    assert(await step("Enable End-to-End Encryption").isDisabled());
    await dialog.getByLabel("I Saved My Recovery Key").check();
    await step("Enable End-to-End Encryption").click();
    await dialog.waitFor({ state: "detached" });
    await page
      .getByText("Only your devices can open your data. The server cannot help you get it back.", {
        exact: true,
      })
      .waitFor();
    assert(recovery);
    return recovery;
  }
  const recovery = await privatize();
  await connector.blocked();

  // The same browser remains unlocked on reload. Another browser needs its own slot.
  await page.reload();
  await page
    .getByText("Only your devices can open your data. The server cannot help you get it back.", {
      exact: true,
    })
    .waitFor();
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
  await page.getByRole("switch", { name: "Enable End-to-End Encryption" }).click();
  await page
    .getByText(
      "Your data is encrypted and the server can open it, so signing in is all you need on a new device.",
      { exact: true }
    )
    .waitFor();
  await connector.check();
  await button("Disconnect").click();
  await button("Disconnect").waitFor({ state: "detached" });
  await connector.revoked();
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
  await administratorEnrollment(browser);
  console.log(
    "Hosted setup, sync, reconnect, encrypted access changes, kept browser key, deceptive vault response, tools, account reset, cross-tab sign-out, and administrator enrollment passed."
  );
} finally {
  await browser.close();
}
