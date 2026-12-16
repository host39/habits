import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { checkIOS } from "#mobile/ios";

function run(command, args, options = {}) {
  if (args[0] === "simctl") console.log(`Running simctl ${args[1]}`);
  const output = execFileSync(command, args, {
    encoding: "utf8",
    timeout: 180_000,
    stdio: ["pipe", "pipe", "inherit"],
    ...options,
  });
  return output?.trim();
}

function simulator(...args) {
  return run("xcrun", ["simctl", ...args]);
}

function bundle(directory, { identifier, productName, version }) {
  const app = join(directory, `${productName}.app`);
  mkdirSync(app);
  const info = {
    CFBundleName: productName,
    LSRequiresIPhoneOS: true,
    CFBundleIdentifier: identifier,
    CFBundleExecutable: productName,
    CFBundlePackageType: "APPL",
    CFBundleVersion: "1",
    CFBundleShortVersionString: version,
    CFBundleSupportedPlatforms: ["iPhoneSimulator"],
    MinimumOSVersion: "15.0",
    UIDeviceFamily: [1, 2],
    UILaunchScreen: {},
    UIApplicationSceneManifest: { UIApplicationSupportsMultipleScenes: false },
  };
  run("plutil", ["-convert", "xml1", "-o", join(app, "Info.plist"), "-"], {
    input: JSON.stringify(info),
  });
  writeFileSync(join(app, "scenario.js"), `return await (${checkIOS})(phase);`);

  // Link the app library with the same SDK and frameworks as Tauri's simulator target.
  const sdk = run("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"]);
  const swift = join(run("xcode-select", ["-p"]), "Toolchains/XcodeDefault.xctoolchain/usr/lib");
  run("xcrun", [
    "--sdk",
    "iphonesimulator",
    "clang",
    "-target",
    "x86_64-apple-ios15.0-simulator",
    "-isysroot",
    sdk,
    "-fobjc-arc",
    "scripts/mobile/simulator.m",
    "packages/native/target/x86_64-apple-ios/debug/libhabits_ios.a",
    `-L${sdk}/usr/lib/swift`,
    `-L${swift}/swift/iphonesimulator`,
    `-L${swift}/swift-5.0/iphonesimulator`,
    "-Wl,-rpath,/usr/lib/swift",
    "-Wl,-dead_strip",
    "-lc++",
    "-lobjc",
    ...[
      "CoreFoundation",
      "Foundation",
      "CoreGraphics",
      "Metal",
      "MetalKit",
      "QuartzCore",
      "Security",
      "UIKit",
      "WebKit",
      "Network",
    ].flatMap((name) => ["-framework", name]),
    "-o",
    join(app, productName),
  ]);
  run("codesign", ["--sign", "-", app]);
  return app;
}

function createPhone() {
  const { devices } = JSON.parse(simulator("list", "devices", "available", "-j"));
  for (const [runtime, list] of Object.entries(devices)) {
    const phones = list.filter(
      (item) => item.name.startsWith("iPhone") && item.deviceTypeIdentifier
    );
    const phone = phones.find((item) => item.name.endsWith("e")) ?? phones[0];
    if (phone) {
      console.log(`Testing on ${phone.name} with ${runtime}`);
      return simulator("create", "Habits", phone.deviceTypeIdentifier, runtime);
    }
  }
  throw new Error("No iPhone simulator runtime available");
}

async function launch(device, identifier, phase) {
  run("xcrun", ["simctl", "launch", device, identifier], {
    env: { ...process.env, SIMCTL_CHILD_HABITS_PHASE: phase },
    timeout: 5 * 60_000,
  });
  const file = join(simulator("get_app_container", device, identifier, "data"), "Documents", phase);
  let progress;
  for (let attempt = 0; attempt < 240; attempt++) {
    if (existsSync(file)) {
      const status = readFileSync(file, "utf8");
      if (!status.startsWith("Waiting for ")) {
        assert.equal(status, "passed");
        console.log(`iOS ${phase} passed`);
        return;
      }
      if (progress !== status) console.log(status);
      progress = status;
    }
    await wait(500);
  }
  throw new Error(`iOS ${phase} timed out. ${progress ?? "No result from the simulator host"}`);
}

async function testPhone(app, identifier) {
  const device = createPhone();
  assert.match(device, /^[a-f0-9-]{36}$/i);
  try {
    // CoreSimulator migrates system data on the first boot of each new phone.
    run("xcrun", ["simctl", "bootstatus", device, "-b"], {
      timeout: 12 * 60_000,
      stdio: "inherit",
    });
    run("xcrun", ["simctl", "install", device, app], { timeout: 9 * 60_000 });
    await launch(device, identifier, "record");
    simulator("terminate", device, identifier);
    await launch(device, identifier, "verify");
    console.log(
      "iOS retained today's completion, history, success and streaks across a cold start."
    );
  } finally {
    simulator("delete", device);
  }
}

const config = JSON.parse(readFileSync("apps/ios/tauri.conf.json", "utf8"));
const directory = mkdtempSync(join(tmpdir(), "habits-"));
try {
  await testPhone(bundle(directory, config), config.identifier);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
