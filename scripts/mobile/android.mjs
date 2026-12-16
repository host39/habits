import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { _android as android } from "playwright-core";
import { recordHabit, verifyHabit } from "#mobile/scenario";

async function launch(device) {
  const result = await device.shell("am start -W -n app.habits/.MainActivity");
  assert.match(result.toString(), /Status: ok/, "Habits did not start");
  const view = await device.webView({ pkg: "app.habits" });
  const page = await view.page();
  await page.waitForURL((url) => url.hostname === "tauri.localhost");
  return page;
}

const devices = await android.devices({ omitDriverInstall: true });
try {
  assert.equal(devices.length, 1, "Expected a single disposable emulator");
  const [device] = devices;
  assert.match(device.serial(), /^emulator-\d+$/);
  const avd = execFileSync("adb", ["-s", device.serial(), "emu", "avd", "name"], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(avd.split(/\r?\n/)[0], "habits-test");
  const first = await launch(device);
  const recorded = await recordHabit(first);

  const home = await device.shell(
    "am start -W -a android.intent.action.MAIN -c android.intent.category.HOME"
  );
  assert.match(home.toString(), /Status: ok/, "Could not background Habits");
  await device.shell("am force-stop app.habits");
  assert.equal((await device.shell("pidof app.habits")).toString().trim(), "");
  await verifyHabit(await launch(device), recorded);
  console.log(
    "Android retained today's completion, history, success and streaks across a cold start."
  );
} finally {
  await Promise.all(devices.map((device) => device.close()));
}
