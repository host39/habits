// Required Notice: Copyright Ajay Tripathi (https://github.com/atb00ker/template-rust-init)
// Adapts the shared recovery scenarios at revision 1d85d006ac8446d41521b8cb84bec4d22b9119dd.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright-core";

// The pinned RSAuth contracts publish TypeScript sources.
registerHooks({
  load(url, context, next) {
    if (!url.includes("/node_modules/") || !url.endsWith(".ts")) return next(url, context);
    const { source } = next(url, { ...context, format: "module" });
    return {
      format: "module",
      shortCircuit: true,
      source: stripTypeScriptTypes(String(source), { mode: "transform" }),
    };
  },
});

const { authRoutes, codeForServer } = await import("@rsauth/contracts");
const { recoveryFixture, totp } = await import("./recovery-fixture.mjs");
const { enrollAuthenticatorSettings } = await import("./mfa-settings.mjs");

const {
  RECOVERY_TEST_API,
  RECOVERY_TEST_WEB,
  RECOVERY_TEST_MAILBOX,
  RECOVERY_TEST_SETUP_TOKEN,
  RECOVERY_EVIDENCE_DIR,
  CHROME_EXECUTABLE,
} = process.env;
assert.ok(RECOVERY_TEST_SETUP_TOKEN, "a disposable setup token is required");
for (const url of [RECOVERY_TEST_API, RECOVERY_TEST_WEB, RECOVERY_TEST_MAILBOX]) {
  assert.equal(new URL(url).hostname, "127.0.0.1", "use disposable loopback services");
}
const fixture = recoveryFixture(RECOVERY_TEST_API, RECOVERY_TEST_MAILBOX);
const email = "recovery@example.test";
const username = "recovery_admin";
const firstPassword = "a local test password";
const codePassword = "a new password from the code";
const linkPassword = "a new password from the link";
const timeout = 20_000;

async function screenshot(page, name) {
  const directory = RECOVERY_EVIDENCE_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  await page.screenshot({ path: join(directory, name) });
}

async function show(page, name) {
  await page.getByRole("heading", { name, exact: true }).waitFor({ state: "visible", timeout });
}

async function safeLanding(page, link) {
  try {
    await page.goto(link);
    await page.waitForFunction(() => location.hash === "", undefined, { timeout });
  } catch {
    throw new Error("the recovery landing did not clear the fragment");
  }
}

async function choosePassword(page, password) {
  await page.getByLabel("New Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm New Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Set Password", exact: true }).click();
  await show(page, "Password Updated");
}

async function checkRevoked(token) {
  await fixture.request(authRoutes.me, { method: "GET", token, status: 401 });
}

async function sendMail(page, route, label) {
  const [response] = await Promise.all([
    page.waitForResponse((candidate) => new URL(candidate.url()).pathname === `/api${route}`),
    button(page, label).click(),
  ]);
  assert.equal(response.status(), 202, "the browser should send the email request");
  assert.ok(
    response.request().postDataJSON().captcha,
    "the browser should attach its ALTCHA answer"
  );
}

async function requestRecovery(page) {
  await page.goto(RECOVERY_TEST_WEB);
  await page.getByText("Forgot password?", { exact: true }).click();
  await page.getByLabel("Email Address", { exact: true }).fill(email);
  const oldMail = await fixture.snapshot();
  await sendMail(page, authRoutes.passwordForgot, "Send Recovery Email");
  await show(page, "Check Your Email");
  await page.waitForFunction(() => document.activeElement?.textContent === "Check Your Email");
  await page.keyboard.press("Tab");
  assert.ok(
    await page
      .getByLabel("Recovery Code", { exact: true })
      .evaluate((field) => document.activeElement === field),
    "keyboard focus should move to the code field"
  );
  return fixture.mailAfter(oldMail, email, "Reset your password");
}

const { data: setup } = await fixture.request(authRoutes.setup, { method: "GET" });
assert.equal(setup.needsSetup, true, "the recovery suite requires a fresh database");
assert.equal(setup.passwordRecovery, true, "the test deployment must enable password recovery");
assert.equal(setup.emailCaptcha, true, "the test deployment must enable the email security check");
assert.equal(setup.administratorPasswordEnrollment, true);
assert.equal(setup.administratorMfaReset, true);
const token = await fixture.register(username, firstPassword, RECOVERY_TEST_SETUP_TOKEN);

const browser = await chromium.launch(
  CHROME_EXECUTABLE ? { executablePath: CHROME_EXECUTABLE } : { channel: "chrome" }
);

async function newPage(browserOrContext, options) {
  const page = await browserOrContext.newPage(options);
  page.setDefaultTimeout(timeout);
  return page;
}

const button = (page, name) => page.getByRole("button", { name, exact: true });

async function signIn(page, password, factor) {
  await page.goto(RECOVERY_TEST_WEB);
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await button(page, "Sign In").click();
  return factor ? verifyFactor(page, factor) : undefined;
}

async function verifyFactor(page, factor) {
  try {
    await page.getByLabel("Authenticator or Recovery Code", { exact: true }).fill(factor);
  } catch {
    throw new Error("the test second-factor field was unavailable");
  }
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) => candidate.url().endsWith(authRoutes.mfaVerify) && candidate.ok()
    ),
    button(page, "Verify").click(),
  ]);
  return (await response.json()).data.token;
}

async function records(token) {
  const response = await fixture.request("/v1/sync", { token, body: {} });
  const pulled = response.pull;
  assert.deepEqual(pulled.map((record) => record.kind).sort(), ["completions", "habits"]);
  for (const record of pulled) assert.deepEqual(Object.keys(record.data).sort(), ["kid", "sealed"]);
  return pulled;
}

async function assertHabit(page) {
  await button(page, "Done, Undo Recovery Test Habit").waitFor({ timeout });
}

async function verifyEmail(page) {
  await button(page, "Account Menu").click();
  await button(page, "Settings").click();
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("button", { name: "Account" })
    .click();
  await page.getByLabel("Current Password", { exact: true }).fill(firstPassword);
  await page.getByLabel("Email Address", { exact: true }).fill(email);
  const before = await fixture.snapshot();
  await button(page, "Send Verification Code").click();
  const code = fixture.codeFrom(await fixture.mailAfter(before, email));
  try {
    await page.getByLabel("Verification Code", { exact: true }).fill(code);
  } catch {
    throw new Error("the verification code field was unavailable");
  }
  await button(page, "Verify Email").click();
  await page.getByText(`Verified email address: ${email}`, { exact: true }).waitFor();
}

async function signInByEmail(browser) {
  const page = await newPage(browser);
  await page.goto(`${RECOVERY_TEST_WEB}/auth/email`);
  await page.getByLabel("Email Address", { exact: true }).fill(email);
  const before = await fixture.snapshot();
  await sendMail(page, authRoutes.emailStart, "Send Sign-In Email");
  const code = fixture.codeFrom(await fixture.mailAfter(before, email));
  try {
    await page.getByLabel("Sign-In Code", { exact: true }).fill(code);
  } catch {
    throw new Error("the email sign-in code field was unavailable");
  }
  await button(page, "Continue").click();
  await assertHabit(page);
  await button(page, "Account Menu").click();
  await page.getByRole("banner").getByRole("button", { name: "Sign Out" }).click();
  await page.close();
}

async function prepareDeviceOnlyVault(page, password, factor) {
  await button(page, "Account Menu").click();
  await button(page, "Settings").click();
  await page.getByRole("switch", { name: "Enable End-to-End Encryption", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Enable End-to-End Encryption" });
  await dialog.locator('input[name="password"]').fill(password);
  await dialog.getByLabel("Unlock With My Sign-In Password").check();
  await button(dialog, "Continue").click();
  const token = await verifyFactor(page, factor);
  const output = dialog.getByRole("status", { name: "Recovery Key" });
  await output.getByText(/-/).waitFor();
  const recovery = await output.textContent();
  assert.ok(recovery);
  await dialog.getByLabel("I Saved My Recovery Key").check();
  await button(dialog, "Enable End-to-End Encryption").click();
  await dialog.waitFor({ state: "detached" });
  return { recovery, token };
}
try {
  const offline = await newPage(browser);
  await offline.route("**/api/auth/setup", (route) => route.abort("internetdisconnected"));
  await offline.goto(`${RECOVERY_TEST_WEB}/auth/recover`);
  await offline.getByRole("alert").waitFor({ state: "visible", timeout });
  assert.equal(
    await offline.getByRole("button", { name: "Send Recovery Email", exact: true }).count(),
    0
  );
  await offline.close();

  const page = await newPage(browser, { viewport: { width: 1280, height: 800 } });
  await signIn(page, firstPassword);
  await button(page, "New Habit").click();
  await page.getByLabel("Name", { exact: true }).fill("Recovery Test Habit");
  await button(page, "Create Habit").click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await button(page, "Mark Done Recovery Test Habit").click();
  await assertHabit(page);
  const initialRecords = await records(token);
  await verifyEmail(page);
  await signInByEmail(browser);
  process.stdout.write("Verified the recovery address and signed in by email.\n");
  const beforeCaptchaChecks = await fixture.snapshot();
  const missing = await fixture.request(authRoutes.passwordForgot, {
    body: { email },
    status: 400,
  });
  assert.equal(missing.code, "INVALID_CAPTCHA");
  const invalid = await fixture.request(authRoutes.emailStart, {
    body: { email, captcha: "invalid" },
    status: 400,
  });
  assert.equal(invalid.code, "INVALID_CAPTCHA");

  const usedProof = await fixture.captcha();
  const { data: unknown } = await fixture.request(authRoutes.passwordForgot, {
    body: { email: "unknown@example.test", captcha: usedProof },
    status: 202,
  });
  const replayedProof = await fixture.request(authRoutes.passwordForgot, {
    body: { email, captcha: usedProof },
    status: 400,
  });
  assert.equal(replayedProof.code, "INVALID_CAPTCHA");
  assert.deepEqual(
    await fixture.snapshot(),
    beforeCaptchaChecks,
    "denied proofs should send no mail"
  );

  const firstMail = await fixture.snapshot();
  const { data: known } = await fixture.startRecovery(email);
  assert.deepEqual(Object.keys(unknown).sort(), Object.keys(known).sort());
  assert.equal(unknown.expiresInSecs, known.expiresInSecs);
  assert.equal(
    unknown.request.length,
    known.request.length,
    "recovery start must not disclose eligibility"
  );
  const earlierMail = await fixture.mailAfter(firstMail, email, "Reset your password");
  const recoveryCodes = await enrollAuthenticatorSettings(page, firstPassword, totp);
  const beforeRecovery = await fixture.login(username, firstPassword, 202);
  const { data: priorSession } = await fixture.request(authRoutes.mfaVerify, {
    body: { challenge: beforeRecovery.challenge, code: recoveryCodes[5] },
  });
  await fixture.request(authRoutes.me, { method: "GET", token: priorSession.token });
  await button(page, "Account Menu").click();
  await page.getByRole("banner").getByRole("button", { name: "Sign Out" }).click();
  const mail = await requestRecovery(page);
  await screenshot(page, "check-your-email-desktop.png");
  // A later request leaves the first mail usable. The browser submits its new request handle.
  const code = fixture.codeFrom(earlierMail);
  assert.equal(await codeForServer("https://different.example.test", code), null);
  await page.getByLabel("Recovery Code", { exact: true }).fill(code);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await choosePassword(page, codePassword);
  await checkRevoked(priorSession.token);
  assert.equal(await fixture.passwordProof(username, firstPassword), null);

  const challenge = await fixture.login(username, codePassword, 202);
  assert.equal(challenge.status, "mfa_required");
  assert.ok(challenge.factors.includes("recovery_code"));
  const { data: intermediate } = await fixture.request(authRoutes.mfaVerify, {
    body: { challenge: challenge.challenge, code: recoveryCodes[0] },
  });
  assert.deepEqual(await records(intermediate.token), initialRecords);
  const open = await newPage(browser);
  await signIn(open, codePassword, recoveryCodes[1]);
  await assertHabit(open);
  process.stdout.write("Recovered by code with retained MFA and server-readable data.\n");
  const { recovery: recoveryKey, token: rotatedSession } = await prepareDeviceOnlyVault(
    open,
    codePassword,
    recoveryCodes[2]
  );
  const privateRecords = await records(rotatedSession);
  process.stdout.write("Captured encrypted records after switching to device-only access.\n");
  await open.close();

  const replay = await fixture.request(authRoutes.passwordReset, {
    body: { token: new URL(fixture.linkFrom(mail)).hash.slice("#token=".length) },
    status: 401,
  });
  assert.equal(replay.code, "INVALID_CODE");

  const pendingMail = await requestRecovery(page);
  const interrupted = await newPage(browser);
  await safeLanding(interrupted, fixture.linkFrom(pendingMail));
  await button(interrupted, "Continue").click();
  await show(interrupted, "Choose a New Password");
  await checkRevoked(rotatedSession);
  await interrupted.reload();
  await show(interrupted, "Recover Your Password");
  assert.ok(await fixture.passwordProof(username, codePassword));
  await interrupted.close();

  const link = fixture.linkFrom(await requestRecovery(page));
  const wrongOrigin = new URL(link);
  wrongOrigin.hostname = "localhost";
  const wrongSite = await newPage(browser);
  let foreignProofRequests = 0;
  wrongSite.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(authRoutes.passwordReset)) {
      foreignProofRequests += 1;
    }
  });
  await safeLanding(wrongSite, wrongOrigin.href);
  await show(wrongSite, "Link Unavailable");
  await wrongSite.close();
  assert.equal(foreignProofRequests, 0, "an untrusted landing must not forward a token");

  const cleanBrowser = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const landing = await newPage(cleanBrowser);
  await safeLanding(landing, link);
  // Closing before redeeming a proof leaves the original mail usable.
  await landing.close();
  const resumed = await newPage(cleanBrowser);
  await safeLanding(resumed, link);
  await resumed.getByRole("button", { name: "Continue", exact: true }).click();
  await choosePassword(resumed, linkPassword);
  await screenshot(resumed, "password-updated-mobile.png");
  process.stdout.write("Recovered from a mailed link in a clean, phone-sized browser.\n");
  await checkRevoked(intermediate.token);
  assert.equal(await fixture.passwordProof(username, codePassword), null);

  // The new sign-in credential does not replace the key on a device-only vault.
  const newToken = await signIn(resumed, linkPassword, recoveryCodes[3]);
  await show(resumed, "Unlock Habits");
  assert.equal(await resumed.getByText("Recovery Test Habit", { exact: true }).count(), 0);
  await resumed.getByLabel("Recovery Key", { exact: true }).fill(recoveryKey);
  await button(resumed, "Unlock").click();
  await assertHabit(resumed);
  await resumed.reload();
  await assertHabit(resumed);
  assert.deepEqual(await records(newToken), privateRecords);
  const renewed = await newPage(browser);
  await signIn(renewed, linkPassword, recoveryCodes[4]);
  await assertHabit(renewed);
  await renewed.close();
  process.stdout.write(
    "Verified the original records and renewed password slot in a new browser.\n"
  );

  // Let the provider's public-authentication window turn over while the email expires.
  const expiryStart = await fixture.snapshot();
  const expiry = await fixture.startRecovery(email);
  const expiryMail = await fixture.mailAfter(expiryStart, email, "Reset your password");
  await new Promise((resolve) => setTimeout(resolve, (expiry.data.expiresInSecs + 1) * 1000));
  const expiredProof = await fixture.request(authRoutes.passwordReset, {
    body: { token: new URL(fixture.linkFrom(expiryMail)).hash.slice("#token=".length) },
    status: 401,
  });
  assert.equal(expiredProof.code, "INVALID_CODE");

  // Exercise enrollment handed over by a verified administrator through RSAuth.
  const { data: invited } = await fixture.request(authRoutes.inviteUser, {
    body: { username: "invited_user", displayName: "Invited User", role: "user" },
    token: newToken,
    status: 201,
  });
  const invite = await newPage(browser);
  const invitationLink = `${RECOVERY_TEST_WEB}/auth/enroll#${invited.enrollment}`;
  await safeLanding(invite, invitationLink);
  await show(invite, "Choose a New Password");
  await invite.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
  );
  await show(invite, "Recovery Unavailable");
  await safeLanding(invite, invitationLink);
  await choosePassword(invite, "a password for the invited user");
  const invitedSession = await fixture.login("invited_user", "a password for the invited user");
  const { data: enrollment } = await fixture.request(authRoutes.enrollUser(invited.user.id), {
    token: newToken,
  });
  await checkRevoked(invitedSession.token);
  const reset = await newPage(browser);
  await safeLanding(reset, `${RECOVERY_TEST_WEB}/auth/enroll#${enrollment.enrollment}`);
  await choosePassword(reset, "an updated password for the invited user");
  assert.equal(
    await fixture.passwordProof("invited_user", "a password for the invited user"),
    null
  );
  const invitedPassword = "an updated password for the invited user";
  const renewedInvite = await fixture.login("invited_user", invitedPassword);
  await fixture.enrollAuthenticator("invited_user", invitedPassword, renewedInvite.token);
  const inviteChallenge = await fixture.login("invited_user", invitedPassword, 202);
  assert.equal(inviteChallenge.status, "mfa_required");
  await fixture.request(authRoutes.resetUserMfa(invited.user.id), {
    method: "DELETE",
    token: newToken,
    status: 204,
  });
  await checkRevoked(renewedInvite.token);
  await fixture.login("invited_user", invitedPassword);
  process.stdout.write("Verified administrator password enrollment and MFA reset.\n");

  const passwordPage = await newPage(browser);
  await passwordPage.goto(RECOVERY_TEST_WEB);
  await passwordPage.locator('input[autocomplete="username"]').fill("invited_user");
  await passwordPage.locator('input[autocomplete="current-password"]').fill(invitedPassword);
  await button(passwordPage, "Sign In").click();
  await button(passwordPage, "Account Menu").click();
  await button(passwordPage, "Settings").click();
  await passwordPage
    .getByRole("navigation", { name: "Settings" })
    .getByRole("button", { name: "Account" })
    .click();
  await button(passwordPage, "Change Password").click();
  const replacement = "a new password after a lost reply";
  await passwordPage.locator('input[name="current"]').fill(invitedPassword);
  await passwordPage.locator('input[name="next"]').fill(replacement);
  await passwordPage.locator('input[name="repeat"]').fill(replacement);
  await passwordPage.route(`**/api${authRoutes.opaquePasswordFinish}`, async (route) => {
    const committed = await route.fetch();
    assert.equal(committed.status(), 200);
    await route.abort();
  });
  await button(passwordPage, "Save New Password").click();
  await passwordPage
    .getByRole("alert")
    .filter({ hasText: "Could not confirm whether your password changed" })
    .waitFor();
  const survivingSession = await passwordPage.evaluate(
    () => JSON.parse(sessionStorage.getItem("habits.session")).token
  );
  await fixture.request(authRoutes.me, { method: "GET", token: survivingSession });
  await fixture.login("invited_user", replacement);
  await passwordPage.close();
} finally {
  await browser.close();
}
let throttled = false;
for (let retry = 0; retry < 15; retry += 1) {
  const result = await fixture.request(authRoutes.passwordForgot, {
    body: { email: "unknown@example.test", captcha: await fixture.captcha() },
    status: [202, 429],
  });
  if (result.code === "RATE_LIMITED") {
    throttled = true;
    break;
  }
}
assert.ok(throttled, "the provider should throttle repeated recovery starts");

process.stdout.write(
  "Passed recovery by code and link, trusted-origin and expiry checks, replay rejection, throttling, retained MFA, administrator recovery, revoked sessions, fresh sign-in, and preserved Habits data in both vault modes.\n"
);
