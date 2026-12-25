import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const folder = process.argv[2];
if (!folder) throw new Error("Provide the plugin output folder.");
const file = "habits.wasm";
const bytes = await readFile(join(folder, file));
if (bytes.length > 4 * 1024 * 1024) throw new Error("Habits exceeds Copilot’s 4 MiB limit.");
const tools = JSON.parse(
  await readFile(new URL("../packages/device/src/tools.json", import.meta.url))
);
const version = /^version = "([^"]+)"$/m.exec(
  await readFile(new URL("../Cargo.toml", import.meta.url), "utf8")
)[1];

const manifest = {
  schemaVersion: 1,
  name: "Habits",
  plugins: [
    {
      id: "habits",
      type: "wasm",
      name: "Habits",
      description: "Search and summarize habits on this device.",
      version,
      path: file,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.length,
      address: "The address of your Habits server",
      secrets: [
        { name: "username", label: "Username" },
        { name: "password", label: "Password, used once to sign in", optional: true },
        { name: "recovery", label: "Recovery key for a device-only account", optional: true },
      ],
      tools,
    },
  ],
};
await writeFile(join(folder, "copilot-plugins.json"), `${JSON.stringify(manifest, null, 2)}\n`);
