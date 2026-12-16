# Frontend Roadmap

- [x] **F1**. Adapt the Rust starter and guard `main` against deletion in the pre-push hook. See #16.
- [x] **F2**. Build the first local frontend with coordinated writes across tabs. See #17.
- [x] **F3**. Complete the responsive habit editor, dashboard, history, statistics and settings for #6. Check [the counting rules](product/metrics.md) against the #12 exercise example.
- [x] **F4**. Verify browser flows at desktop and phone sizes, local-only storage, tab conflicts and accessible controls.
- [x] **F5**. Verify the merged tree on `main` and retire the temporary screenshots. See #18 and #15.
- [x] **F6.a**. Verified Android (#7) against Chrome after a cold start in [the main run for #20](https://github.com/host39/habits/actions/runs/49881465157).
- [x] **F6.b**. Verified iOS (#8) on an iPhone 17e simulator running iOS 26.4 in [the main run for #21](https://github.com/host39/habits/actions/runs/49901248023/attempts/2).
- [ ] **F7**. Resume shared persistence, authentication and suite links only when backend work is in scope.

## Mobile Checks

| Step | Task | Tier | Why | Depends On | Gate | Files |
| --- | --- | --- | --- | --- | --- | --- |
| F6.a | Record a daily habit in Chrome and Android | Sol for the scenario, Astra for integration and review | Detect WebView and storage differences | F5 | Chrome and Android restart checks | `scripts/mobile/`, `native.mk`, `.github/workflows/native.yml` |
| F6.b | Repeat the check on iOS | Astra for simulator integration | Verify persistence in WKWebView | F6.a | iPhone simulator restart | `apps/ios/`, `scripts/mobile/`, `.github/workflows/native.yml` |

Chrome, the Android 15 emulator and the iPhone simulator each recorded a daily habit in a fresh profile. After reopening, all three showed one completion on the correct date, 100% success and one-day current and best streaks. The native checks terminated the app between launches. The first iOS run on `main` timed out loading the page. The retry passed on the same commit.

The browser checks also cover the historical best streak after a missed day, keyboard focus between completions and the selected calendar date after Back. Chromium and WebKit passed the habit lifecycle checks.

## How to Resume

The frontend is complete through F6.b. The UI guide remains in #6. The temporary design branch was removed without merging its screenshots. Keep `main` and the default branch.

F7 awaits backend scope. Before resuming, check the open issues, dependencies, pull requests and latest workflows on `main`. Authentication (#10) and the API (#11) are prerequisites for the Taskies (#4) and Milestones (#5) integrations. Service hardening (#13) and self-hosting (#14) also remain open.

For frontend changes, run `make check`, `make ci` and `make build`. In a fresh profile, repeat the [exercise example](product/metrics.md#exercise-example), archive and restore it, then confirm a stale tab cannot overwrite changes. Verify the [Android](../apps/apk/README.md) and [iOS](../apps/ios/README.md) restart checks when changing mobile behavior.
