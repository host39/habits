# Habits: iOS

The Tauri 2 app for iOS: the `apps/web` build in a system web view, with the shared commands and setup from [packages/native](../../packages/native/README.md).

| Part | Where |
| --- | --- |
| Entry point | `src/lib.rs`: the `#[tauri::mobile_entry_point]`, plugins, and the commands |
| Configuration | `tauri.conf.json`, permissions in `capabilities/`, icons in `icons/ios` |

## Build

`make ipa` builds the unsigned `gen/apple/build/arm64/Habits.ipa`. It needs a Mac with Xcode, and no Apple developer account. The first run writes the Xcode project to `gen/apple`, which is not committed. `pnpm --filter @habits/ios tauri ios dev` runs the app in the simulator.

## Install

The app is distributed through [AltStore Classic](https://faq.altstore.io/altstore-classic/your-altstore) only, which signs it with the Apple Account of the person who installs it. There is no App Store or TestFlight build.

1. Set up AltStore Classic on the iPhone with AltServer on a computer.
2. Get the `.ipa`: open the newest run of the **Desktop and mobile apps** workflow on GitHub (signed in), download the `ios` artifact and unzip it.
3. In AltStore, open My Apps, tap +, and choose the file.

A free Apple Account can have three such apps active at once, AltStore included, and each stops opening after 7 days. AltStore refreshes them while the iPhone can reach AltServer. Installing a newer `.ipa` over the app keeps its data; deleting the app deletes it.

## Simulator Verification

The **Desktop and mobile apps** workflow builds the `.ipa` and compiles the app for the Intel iPhone simulator. Select `ios_only` on a manual run to check a branch before merging. The job runs only while the Actions variable `IOS_BUILDS` is `true`.

A simulator-only host calls the app's Tauri entry point and drives the rendered controls in WKWebView. It creates a daily habit, records a completion, terminates the app and opens it again on the same simulator. Both launches must show the completed day, a total of one, one-day streaks and 100% success. The job removes its temporary simulator. The test host stays out of device builds.
