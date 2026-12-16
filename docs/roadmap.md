# Frontend Roadmap

- [x] **F1**. Adapt the Rust starter and guard `main` against deletion in the pre-push hook. See #16.
- [x] **F2**. Build the first local frontend with coordinated writes across tabs. See #17.
- [x] **F3**. Complete the responsive habit editor, dashboard, history, statistics and settings for #6. Check [the counting rules](product/metrics.md) against the #12 exercise example.
- [x] **F4**. Verify browser flows at desktop and phone sizes, local-only storage, tab conflicts and accessible controls.
- [ ] **F5**. Verify the merged tree on `main` and finish temporary design cleanup in #15.
- [ ] **F6**. On Android (#7) and iOS (#8), record a habit on a device or simulator, reopen the app and compare history, success and streaks with the browser.
- [ ] **F7**. Resume shared persistence, authentication and suite links only when backend work is in scope.

## How to Resume

Check the default branch and open pull requests. The frontend branch is `codex/habits-frontend-mvp` until merged. Use #6 and #15 for the final merge and cleanup state. Keep `main` and the default branch. The screenshot branch must never enter the source tree.

Run `make check`, `make ci` and the production web build. In a fresh browser profile, repeat the exercise example, archive and restore it, then verify that a stale second tab cannot overwrite changes. For F6, check the latest native workflow separately from runtime verification. The previous iOS job could not acquire a macOS runner.
