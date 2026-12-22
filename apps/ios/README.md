# Habits: iOS

The Tauri 2 app for iOS: the `apps/web` build in a system web view, with the shared commands and setup from [packages/native](../../packages/native/README.md).

| Part | Where |
| --- | --- |
| Entry point | `src/lib.rs`: the `#[tauri::mobile_entry_point]`, plugins, and the commands |
| Configuration | `tauri.conf.json`, permissions in `capabilities/`, icons in `icons/ios` |

## Build

iOS needs a Mac with Xcode. From this folder, run `pnpm tauri ios init` once (it writes the Xcode project to `gen/apple`), then `pnpm tauri ios dev` or `pnpm tauri ios build` with your Apple team.

## Simulator Verification

The **Desktop and mobile apps** workflow compiles the embedded frontend and the iOS library for ARM devices and the Intel iPhone simulator. Select `ios_only` on a manual run to check a branch before merging. This job is off until work on the iOS app starts; set the repository variable `IOS_BUILDS` to `true` to turn it on.

A simulator-only host calls the app's Tauri entry point and drives the rendered controls in WKWebView. It creates a daily habit, records a completion, terminates the app and opens it again on the same simulator. Both launches must show the completed day, a total of one, one-day streaks and 100% success. The job removes its temporary simulator. The test host stays out of device builds.
