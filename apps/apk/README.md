# Habits: Android

The Tauri 2 app for Android: the `apps/web` build in a system web view, with the shared commands and setup from [packages/native](../../packages/native/README.md).

| Part | Where |
| --- | --- |
| Entry point | `src/lib.rs`: the `#[tauri::mobile_entry_point]`, plugins, and the commands |
| Configuration | `tauri.conf.json` (identifier, Content Security Policy), permissions in `capabilities/`, icons in `icons/android` |
| Android project | `gen/android`: written by `tauri android init` on the first `make apk`; commit it once you change it (permissions, Kotlin plugins, signing) |

## Build

| Command | Does |
| --- | --- |
| `make apk` | Builds a debug APK for 64-bit ARM phones into `gen/android/app/build/outputs/apk/` (needs the Android SDK, the NDK in `NDK_HOME`, and Java 21) |
| `pnpm --filter @habits/apk tauri android dev` | Runs the app on a connected phone or emulator |

CI builds a debug APK for ARM64 phones and the x86_64 emulator. It records the same daily habit in Chrome and an Android 15 emulator, then checks the completion, history, success and streaks after reopening each app. The APK uses a debug key for testing.
