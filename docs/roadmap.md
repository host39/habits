# Habits Roadmap

- [x] **F1**. Adapt the Rust starter and guard `main` against deletion in the pre-push hook. See #16.
- [x] **F2**. Build the first local frontend with coordinated writes across tabs. See #17.
- [x] **F3**. Complete the responsive habit editor, dashboard, history, statistics and settings for #6. Check [the counting rules](product/metrics.md) against the #12 exercise example.
- [x] **F4**. Verify browser flows at desktop and phone sizes, local-only storage, tab conflicts and accessible controls.
- [x] **F5**. Verify the merged tree on `main` and retire the temporary screenshots. See #18 and #15.
- [x] **F6.a**. Verified Android (#7) against Chrome after a cold start in [the main run for #20](https://github.com/host39/habits/actions/runs/49881465157).
- [x] **F6.b**. Verified iOS (#8) on an iPhone 17e simulator running iOS 26.4 in [the main run for #21](https://github.com/host39/habits/actions/runs/49901248023/attempts/2).
- [x] **F7.a**. Use RSAuth for first setup, sign-in, session checks and sign-out (#10).
- [x] **F7.b**. Store account-owned habits and completion events and expose the [REST and sync API](openapi.md) (#11).
- [x] **F7.c**. Package the [hosted app](deployment-container.md) with PostgreSQL (#14).
- [x] **F7.d**. Enforce ownership, limits and browser policies. Track [dependency advisories](dependencies.md) (#13).
- [ ] **F7.e**. Verify the Taskies link against the published shared contract and a working Taskies client (#4).

## Mobile Checks

| Step | Task | Tier | Why | Depends On | Gate | Files |
| --- | --- | --- | --- | --- | --- | --- |
| F6.a | Record a daily habit in Chrome and Android | Sol for the scenario, Astra for integration and review | Detect WebView and storage differences | F5 | Chrome and Android restart checks | `scripts/mobile/`, `native.mk`, `.github/workflows/native.yml` |
| F6.b | Repeat the check on iOS | Astra for simulator integration | Verify persistence in WKWebView | F6.a | iPhone simulator restart | `apps/ios/`, `scripts/mobile/`, `.github/workflows/native.yml` |

Chrome, the Android 15 emulator and the iPhone simulator each recorded a daily habit in a fresh profile. After reopening, all three showed one completion on the correct date, 100% success and one-day current and best streaks. The native checks terminated the app between launches. The first iOS run on `main` timed out loading the page. The retry passed on the same commit.

The browser checks also cover the historical best streak after a missed day, keyboard focus between completions and the selected calendar date after Back. Chromium and WebKit passed the habit lifecycle checks.

## Hosted Checks

| Step | Task | Tier | Why | Depends On | Gate | Files |
| --- | --- | --- | --- | --- | --- | --- |
| F7.a | Sign in and revoke | Astra | Protect accounts | F6 | Provider and browser tests | `packages/middleware`, `apps/web/src/auth` |
| F7.b | Save and synchronize | Astra | Preserve ownership and history | F7.a | PostgreSQL router and contract tests | `packages`, `apps/api` |
| F7.c | Start a fresh installation | Astra and Sol | Verify deployment | F7.b | Compose, readiness and Chrome | `Dockerfile`, `compose.example.yml`, `scripts/test-hosted.mjs` |
| F7.d | Verify access and input limits | Astra and Sol | Protect hosted data | F7.b | Two-account tests and dependency review | `apps/api/tests`, `packages/middleware` |
| F7.e | Complete a linked task from either app | Astra | Confirm one event and the next occurrence | F7.b and Taskies | Two-client round trip | `apps/api/tests` |

For F7.e, check [the integration contract](https://github.com/host39/taskies/issues/148) and [the Taskies client](https://github.com/host39/taskies/issues/129) first. Habits supports RRULE schedules, device-generated IDs, links, sync, exact CORS origins and `/habits/{id}`. Taskies devices coordinate the link with encryption off. Habits never calls Taskies or stores its tokens. Milestones (#5) is separate.

For frontend changes, run `make check`, `make ci` and `make build`. In a fresh profile, repeat the [exercise example](product/metrics.md#exercise-example), archive and restore it, then confirm a stale tab cannot overwrite changes. Verify the [Android](../apps/apk/README.md) and [iOS](../apps/ios/README.md) restart checks when changing mobile behavior.
