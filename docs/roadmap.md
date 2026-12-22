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
- [x] **F7.d**. Enforce ownership, limits and browser policies. Track [dependency advisories](dependency-updates.md#accepted-advisories) (#13).
- [x] **F7.e.1**. Check canonical schedules, replay across two cursors, browser preflight and signed-out habit links in Habits.
- [x] **F7.e.2**. Enforce opt-in and exact revisions for linked writes, and share scheduled slot IDs with Taskies.
- [x] **F7.f**. Show linked apps from synced records, pick up changes from other devices when Habits returns to view, and recover from a lost connection without signing in again.
- [x] **F7.g**. Encrypt accounts end to end, with one crate for the habit rules on the server and the device ([ADR-006](adr/006-end-to-end-encryption.md), #57).
- [ ] **F7.e**. Verify the Taskies link against the published shared contract and a working Taskies client (#4).

## Mobile Checks

| Step | Task | Tier | Why | Depends On | Gate | Files |
| --- | --- | --- | --- | --- | --- | --- |
| F6.a | Record a daily habit in Chrome and Android | Sol for the scenario, Astra for integration and review | Detect WebView and storage differences | F5 | Chrome and Android restart checks | `scripts/mobile/`, `native.mk`, `.github/workflows/native.yml` |
| F6.b | Repeat the check on iOS | Astra for simulator integration | Verify persistence in WKWebView | F6.a | iPhone simulator restart | `apps/ios/`, `scripts/mobile/`, `.github/workflows/native.yml` |

Chrome, the Android 15 emulator and the iPhone simulator each recorded a daily habit in a fresh profile. After reopening, all three showed one completion on the correct date, 100% success and one-day current and best streaks. The native checks terminated the app between launches. The first iOS run on `main` timed out loading the page. The retry passed on the same commit.

The browser checks also cover the historical best streak after a missed day, keyboard focus between completions and correcting a past day from the year planner. Chromium and WebKit passed the habit lifecycle checks.

## Hosted Checks

| Step | Task | Tier | Why | Depends On | Gate | Files |
| --- | --- | --- | --- | --- | --- | --- |
| F7.a | Sign in and revoke | Astra | Protect accounts | F6 | Provider and browser tests | `packages/middleware`, `apps/web/src/auth` |
| F7.b | Save and synchronize | Astra | Preserve ownership and history | F7.a | PostgreSQL router and contract tests | `packages`, `apps/api` |
| F7.c | Start a fresh installation | Astra and Sol | Verify deployment | F7.b | Compose, readiness and Chrome | `apps/api/Dockerfile`, `deploy/compose.yml`, `scripts/test-hosted.mjs` |
| F7.d | Verify access and input limits | Astra and Sol | Protect hosted data | F7.b | Two-account tests and dependency review | `apps/api/tests`, `packages/middleware` |
| F7.e.1 | Check the Habits side | Astra and Sol | Give client developers a tested API baseline | F7.b and F7.c | Contract tests, PostgreSQL and Chrome | `packages/contracts`, `apps/api`, `scripts/test-hosted.mjs` |
| F7.e.2 | Gate linked writes | Astra and Sol | Preserve undo across retries | F7.e.1 and Taskies #148 | PostgreSQL, API-only and browser tests | `apps/api`, `packages`, `apps/web/src/habits` |
| F7.e | Complete a linked task from either app | Astra | Confirm one event and the next occurrence | F7.e.2 and Taskies | Two-client round trip | `apps/api/tests` |

## How to Resume

1. Check the current `main` tree, open PRs and CI. The hosted baseline landed in #23 with [API and Chrome checks](https://github.com/host39/habits/actions/runs/49929614042) and [native checks](https://github.com/host39/habits/actions/runs/49929614097).
2. Resume #4 at F7.e. Use [the shared contract](https://github.com/host39/taskies/blob/main/docs/integrations.md) and check [the client link engine](https://github.com/host39/taskies/issues/149) and [the Taskies integration](https://github.com/host39/taskies/issues/129). The client can develop against F7.e.2 without waiting for #4 to close. Check flexible weekly targets and multiple daily slots against the contract.
3. With Taskies encryption off, allow its exact web origin and open `/habits/{id}` from a linked task. Complete an occurrence in each app on separate dates, replay each change and check one event per occurrence and the correct next task date. Habits owns history and never calls Taskies or stores its tokens.
4. Keep #4 open until the two-app check passes on `main`. Track the Milestones summary in #5 separately.

For frontend changes, run `make check` and `make build`. In a fresh profile, repeat the [exercise example](product/metrics.md#exercise-example), archive and restore it, then confirm a stale tab cannot overwrite changes. Verify the [Android](../apps/apk/README.md) and [iOS](../apps/ios/README.md) restart checks when changing mobile behavior.
