# Frontend Roadmap

- [x] Inspect the Rust template, Habits requirements and design, and Taskies conventions.
- [x] Merge the adapted starter and add a local deletion guard for `main`. GitHub ruleset creation needs repository administration access.
- [ ] Build the responsive Habits frontend to match issue #6, with the Tauri v2 shells and clearly identified local-only data.
- [ ] Verify the UI, accessibility, and security; record what needs the future shared backend.
- [ ] Merge finished frontend work and clean up merged branches.
- [ ] Complete issue #15 only after the frontend MVP exists and its design references have been replaced.

## How To Resume

Start from `main` and the current open pull requests. Follow issues #6–#8 and their shared design, keep the `design-assets` branch until issue #15's prerequisites are met, and keep backend implementation out of this frontend phase. Habit data and cross-device synchronization require the future shared API; do not present placeholder data as synced account data.
