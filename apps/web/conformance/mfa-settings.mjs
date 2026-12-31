import assert from "node:assert/strict";

export async function enrollAuthenticatorSettings(page, password, totp) {
  const controls = (name) => page.getByRole("button", { name, exact: true });
  await controls("Set Up Authenticator").click();
  const form = page.locator("form").filter({ has: controls("Continue") });
  await form.getByLabel("Current Password", { exact: true }).fill(password);
  await form.getByRole("button", { name: "Continue", exact: true }).click();
  const secret = await page.getByLabel("Authenticator Setup Key").textContent();
  assert.ok(secret, "the new authenticator key should be visible after password confirmation");
  const codeField = page.getByLabel("Authenticator Code", { exact: true });
  const submit = controls("Confirm Authenticator");
  async function confirm(expected) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (candidate) => new URL(candidate.url()).pathname === "/api/auth/mfa/totp/confirm"
      ),
      submit.click(),
    ]);
    assert.equal(response.status(), expected);
    return response;
  }

  const now = Math.floor(Date.now() / 30_000);
  const currentCodes = new Set([-2, -1, 0, 1, 2, 3].map((offset) => totp(secret, now + offset)));
  const invalid = Array.from({ length: 7 }, (_, index) => String(index).padStart(6, "0")).find(
    (value) => !currentCodes.has(value)
  );
  assert.ok(invalid);
  await codeField.fill(invalid);
  assert.equal((await (await confirm(401)).json()).code, "INVALID_CODE");
  await codeField.waitFor();
  await page.getByRole("alert").waitFor();

  const slot = Math.floor(Date.now() / 30_000);
  await codeField.fill(totp(secret, slot - 1));
  await confirm(204);
  await page
    .getByLabel("Authenticator or Recovery Code", { exact: true })
    .fill(totp(secret, Math.floor(Date.now() / 30_000)));
  await controls("Generate Recovery Codes").click();

  const list = page.getByRole("list", { name: "New Sign-In Recovery Codes" });
  await list.waitFor();
  const codes = await list.getByRole("listitem").allTextContents();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  await controls("Done").click();
  await list.waitFor({ state: "detached" });
  await page.getByText("10 unused codes", { exact: true }).waitFor();
  return codes;
}
