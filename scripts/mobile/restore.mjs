import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verifyHabit } from "#mobile/scenario";

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}

export async function checkRestore(page, recorded) {
  await button(page, "Account Menu").click();
  await button(page, "Settings").click();
  const saved = () => page.evaluate(() => localStorage.getItem("habits.local"));
  const original = JSON.parse(await saved());
  const download = page.waitForEvent("download");
  await button(page, "Download JSON").click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "habits.json");
  const buffer = await readFile(await file.path());
  assert.deepEqual(JSON.parse(buffer.toString()), original);

  async function choose(buffer) {
    const picker = page.waitForEvent("filechooser");
    await button(page, "Import JSON").click();
    await (await picker).setFiles({ name: "habits.json", mimeType: "application/json", buffer });
  }

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await choose(buffer);
  await button(page, "Restore Profile").click();
  await page.getByText("Local profile restored.").waitFor();
  await page.reload();
  assert.deepEqual(JSON.parse(await saved()), original);
  await verifyHabit(page, recorded);

  await button(page, "Account Menu").click();
  await button(page, "Settings").click();
  const before = await saved();
  const damaged = [...original, { ...original[0], id: "another", name: "" }];
  await choose(Buffer.from(JSON.stringify(damaged)));
  await page.getByRole("alert").filter({ hasText: "valid Habits" }).waitFor();
  assert.equal(await saved(), before);

  await choose(Buffer.from("[]"));
  const dialog = page.getByRole("dialog", { name: "Restore Local Profile" });
  await dialog.getByText(/replace all local habits/i).waitFor();
  await button(dialog, "Cancel").click();
  assert.equal(await saved(), before);

  await choose(Buffer.from("[]"));
  await dialog.waitFor();
  const newer = JSON.stringify([{ ...original[0], name: "Edited elsewhere" }]);
  await page.evaluate((raw) => localStorage.setItem("habits.local", raw), newer);
  await button(dialog, "Restore Profile").click();
  await page.getByText(/Habits Changed In Another Tab/).waitFor();
  assert.equal(await saved(), newer);

  await choose(buffer);
  await button(dialog, "Restore Profile").click();
  await page.getByText("Local profile restored.").waitFor();
  assert.deepEqual(JSON.parse(await saved()), original);
}
