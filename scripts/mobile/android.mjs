import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { _android as android } from "playwright-core";
import { recordHabit, verifyHabit } from "#mobile/scenario";

const ATTACH_ATTEMPTS = 3;

/** Names the step that hangs: Playwright attaches to a web view without a deadline of its own. */
async function step(name, work, limit = 30_000) {
  const start = Date.now();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} took over ${limit} ms`)), limit);
  });
  try {
    const result = await Promise.race([work(), deadline]);
    console.log(`${name}: ${Date.now() - start} ms`);
    return result;
  } finally {
    clearTimeout(timer);
  }
}

async function connect() {
  const devices = await android.devices({ omitDriverInstall: true });
  assert.equal(devices.length, 1, "Expected a single disposable emulator");
  const [device] = devices;
  assert.match(device.serial(), /^emulator-\d+$/);
  return device;
}

function close() {
  return step("Close the device connection", () => device.close(), 5_000);
}

/** An attach that hangs never recovers, so each retry uses a fresh connection to the same app. */
async function attach() {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await step(
        `Attach to the web view, attempt ${attempt}`,
        async () => {
          const view = await device.webView({ pkg: "app.habits" });
          const page = await view.page();
          assert.ok(page, "The web view has no page yet");
          return page;
        },
        20_000
      );
    } catch (error) {
      if (attempt === ATTACH_ATTEMPTS) throw error;
      console.log(error.message);
      await close();
      device = await step("Reconnect", connect);
    }
  }
}

async function launch() {
  const result = await step("Start Habits", () =>
    device.shell("am start -W -n app.habits/.MainActivity")
  );
  assert.match(result.toString(), /Status: ok/, "Habits did not start");
  const page = await attach();
  await page.waitForURL((url) => url.hostname === "tauri.localhost");
  return page;
}

let device = await step("Connect", connect);
try {
  const avd = execFileSync("adb", ["-s", device.serial(), "emu", "avd", "name"], {
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(avd.split(/\r?\n/)[0], "habits-test");
  const first = await launch();
  const recorded = await step("Record a habit", () => recordHabit(first), 60_000);

  const home = await step("Background Habits", () =>
    device.shell("am start -W -a android.intent.action.MAIN -c android.intent.category.HOME")
  );
  assert.match(home.toString(), /Status: ok/, "Could not background Habits");
  await device.shell("am force-stop app.habits");
  assert.equal((await device.shell("pidof app.habits")).toString().trim(), "");
  const second = await launch();
  await step("Verify the habit", () => verifyHabit(second, recorded), 60_000);
  console.log(
    "Android retained today's completion, history, success and streaks across a cold start."
  );
} catch (error) {
  const log = ["-s", device.serial(), "logcat", "-d", "-t", "200"];
  console.error(execFileSync("adb", log, { encoding: "utf8", timeout: 10_000 }));
  throw error;
} finally {
  await close();
}
