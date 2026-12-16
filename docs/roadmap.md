# Frontend Roadmap

- [x] **F1**. Adapt the Rust starter and guard `main` against deletion in the pre-push hook. See #16.
- [x] **F2**. Build the first local frontend with coordinated writes across tabs. See #17.
- [x] **F3**. Complete the responsive habit editor, dashboard, history, statistics and settings for #6. Check [the counting rules](product/metrics.md) against the #12 exercise example.
- [x] **F4**. Verify browser flows at desktop and phone sizes, local-only storage, tab conflicts and accessible controls.
- [x] **F5**. Verify the merged tree on `main` and retire the temporary screenshots. See #18 and #15.
- [x] **F6.a**. Verified Android (#7) against Chrome after a cold start in [the main run for #20](https://github.com/host39/habits/actions/runs/49881465157).
- [ ] **F6.b**. Verify iOS (#8) on a simulator against the same completion, history, success and streak expectations.
- [ ] **F7**. Resume shared persistence, authentication and suite links only when backend work is in scope.

## Mobile Checks

| Step | Task | Tier | Why | Depends On | Gate | Files |
| --- | --- | --- | --- | --- | --- | --- |
| F6.a | Record a daily habit in Chrome and Android | Sol for the scenario, Astra for integration and review | Detect WebView and storage differences | F5 | Chrome and Android restart checks | `scripts/mobile/`, `native.mk`, `.github/workflows/native.yml` |
| F6.b | Repeat the check on iOS | Astra for simulator integration | Verify persistence in WKWebView | F6.a | iPhone simulator restart | `apps/ios/`, `scripts/mobile/`, `.github/workflows/native.yml` |

## How to Resume

Check open pull requests and the latest `main` run of Desktop and mobile apps. Continue with the first unchecked step. The web MVP landed in #18. The UI guide remains in #6. The temporary branch was removed without merging its screenshots. Keep `main` and the default branch.

Run `make check`, `make ci` and the production web build. In a fresh browser profile, repeat the exercise example, archive and restore it, then verify that a stale second tab cannot overwrite changes. Browser checks passed in Chromium and WebKit. For F6.b, run the iOS job on the branch. Confirm both the record and verify phases on `main` before closing #8. Keep backend and suite work deferred.
