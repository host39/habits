# Habits in Copilot

The read-only Habits plugin runs in the Copilot device's WebAssembly host. It syncs encrypted
records from Habits and runs the same engine as the web app. Use `search_habits` and
`habit_summary` in a chat.

Enter the Habits origin, username and password in Copilot's plugin settings. The origin must
match Habits' `AUTH_PUBLIC_URL`. Passwords and recovery keys are used locally and cleared after
use. When Habits allows the server to open the account, the module asks RSAuth for the account
key. For a device-only account, use an existing password slot or enter its recovery key in the
plugin settings. The module refuses a missing or inconsistent vault. Sign in again if the Habits
session ends. End the plugin session from Habits when removing its access.

For a device-only account, Copilot reads only records encrypted with the current key.
The plugin is read-only and cannot see whether your browser finished re-encrypting records.
If any record still uses an older key, the tool stops without returning a partial result.
Open Habits in your browser, sync and check Settings for unfinished re-encryption before
trying again.

The tools return habit names, ids and summaries. Tool results become part of the chat and can
reach its provider. The Habits key and session are kept in Copilot's device secret storage.
A Copilot browser is subject to the Copilot site's trust model.

Build a module for a compatible Copilot host with:

```bash
rustup target add wasm32-unknown-unknown
bash scripts/build-copilot.sh dist/copilot
```

The output folder contains `habits.wasm` and `copilot-plugins.json`. Serve that folder as a
Copilot plugin source. Open the source in **Settings → Plugins → Plugin Sources**, review the
listed tools, and install Habits on the device.

When using Copilot in a browser, add the exact Copilot origin to Habits'
`CORS_ALLOWED_ORIGINS`. The desktop host does not need a browser CORS entry.
