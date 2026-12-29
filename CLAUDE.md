# Habits Development

Before starting a substantial task, check the current [DotMCP development working agreement](https://github.com/atb00ker/dotmcp/blob/main/development/CLAUDE.md) and its linked rules and skills on the default branch. Follow the guidance relevant to the task alongside the user’s latest instructions and this repository’s instructions. If DotMCP is unavailable, use the owner’s reviewed brief and local guidance, and report the access limitation.

Start with the [DotMCP development working agreement](https://github.com/atb00ker/dotmcp/blob/main/development/CLAUDE.md). Follow its links for the current task, including planning, review and shipping. This file maps those steps to the workspace. When private DotMCP access is unavailable, use the owner's reviewed brief and the repository's own instructions.

Habits runs locally or with a hosted account. The Rust (axum) API serves RSAuth, account-owned habits, completions and device sync. The React web app also runs inside the Tauri clients.

## Workspace

| Area | Local guidance |
| --- | --- |
| Layers and dependencies | [Architecture](.claude/skills/architecture/SKILL.md), [ADR-001](docs/adr/001-domain-driven-design.md) and [boundary checks](boundaries.config.mjs) |
| Habit rules | `packages/domain`, used by the server and as WebAssembly by the web app. Run `make wasm` after a change |
| Encryption | [ADR-006](docs/adr/006-end-to-end-encryption.md) and the shared vault in RSAuth |
| Domain features | [Add a domain](.claude/skills/add-domain/SKILL.md) in `packages/core`, implement ports in `packages/database` and wire services in `apps/api` |
| HTTP and shared types | [API response patterns](.claude/skills/api-response-patterns/SKILL.md), [contract generation](docs/adr/004-contracts-and-type-sharing.md) and [Bruno tests](.claude/skills/bruno-tests/SKILL.md) |
| Authentication | [RSAuth integration](.claude/rules/rsauth.md) in `packages/middleware` |
| Database and runtime | [SQLx migrations](.claude/rules/migrations.md), [container deployment](docs/deployment-container.md) and [environment variables](docs/env.md) |
| Logs and errors | [Structured logging](.claude/rules/structured-logging.md) and [error messages](.claude/skills/dotted-error-messages/SKILL.md) |
| Web and assets | [Page titles](.claude/rules/document-titles.md), [shared styles](.claude/rules/shared-css-styles.md), [illustrations](.claude/skills/undraw-illustrations/SKILL.md) and [brand assets](.claude/skills/brand-kit/SKILL.md) |
| Desktop and mobile | [Shared native code](packages/native/README.md), [desktop](apps/dca/README.md) and [Android](apps/apk/README.md) |
| Install and offline use | [Progressive web app](docs/pwa.md): list every path the server answers in `serverPaths` |
| Maintenance | [Version files and migration hook](.claude/skills/version-bump/SKILL.md), [dependency updates](docs/dependency-updates.md) and [template conventions](https://github.com/atb00ker/template-rust-init/blob/main/docs/template/README.md) (log shared changes in the template's `docs/template/changes.md`) |

The [package map](README.md#package-map) describes the checkout. Read applicable [path rules](.claude/rules/) for the files you touch. The API uses port 3000 and the web dev server uses 4000 by default.

## Local Checks

Select checks using [DotMCP's verification guidance](https://github.com/atb00ker/dotmcp/blob/main/development/skills/run-checks/SKILL.md) and the repository's [CI path selection](scripts/ci-scope.sh). Run commands from the workspace root.

| Change | Commands |
| --- | --- |
| Markdown, rules or skills | `pnpm check:markdown` and `pnpm exec markdownlint ".claude/**/*.md"` for hidden instructions. Verify changed links and examples. |
| Rust | `cargo fmt --all --check`, `cargo clippy --workspace --all-targets --all-features -- -D warnings`, `bash scripts/lint-rust-imports.sh`, `cargo test --workspace`, `pnpm boundaries` |
| Web | `make wasm`, `pnpm check:all`, `pnpm type-check`, `pnpm test`, `pnpm --filter @habits/web build` |
| Contracts | `make contracts` regenerates `packages/contracts/ts/generated/`. Review new files, update the Zod validators and check API and web consumers. |
| Database or API behavior | `bash scripts/with-readonly-fixture.sh bash scripts/with-env.sh apps/api/.env.local cargo test --release --workspace --locked -- --ignored` runs PostgreSQL tests. The release build matches the hosted deadline for the large-account test. `bash scripts/test-bruno.sh` runs API tests and can start the server. Verify that both use isolated fixtures first. |
| Desktop and mobile apps | `make native-check` (needs WebKitGTK); `scripts/mobile` holds the browser and emulator tests that `native.yml` runs |
| Integrated workspace or dependency changes | `make check` formats files, runs lint, type checks, tests and boundaries. CI regenerates TypeScript bindings to check for drift. After a dependency change, `make audit` checks advisories, licenses and sources against [`deny.toml`](deny.toml); the Security workflow runs it too. |

Use `make help` to discover optional targets. The Tauri shells use a separate Cargo workspace with platform-specific prerequisites. Consult [platform scope](https://github.com/atb00ker/dotmcp/blob/main/development/rules/PLATFORMS.md) before starting platform work.

After a Biome upgrade, run `pnpm biome migrate --write` if fields are deprecated. Keep the local schema path in `biome.json`.

## Local Safeguards

- [Claude permissions](.claude/settings.json) govern local commands. `make setup`, `make dev` and `make dev-api` start infrastructure. Setup also migrates and seeds. Starting the server can apply migrations. Keep configured database changes and resets under developer control. `make clean` deletes the database volume.
- Husky runs [staged checks](.husky/pre-commit) and the [push guard](.husky/pre-push). Refresh the cached default after a branch change with `git remote set-head origin --auto`. The [local deletion helper](scripts/delete-merged-branch) requires verified ancestry. Follow [DotMCP shipping](https://github.com/atb00ker/dotmcp/blob/main/development/skills/ship-change/SKILL.md) for rebased changes.

## Repository Rules

- Server services live in `habits-core`; sqlx adapters in `habits-database`. No domain logic in repositories or handlers.
- Habit rules (validation, schedules, streaks, statistics) live in `habits-domain` and nowhere else. It does no IO and takes the day as an argument. The web app calls it through `@habits/wasm` and never repeats a rule in TypeScript.
- Every hosted account sends and stores only sealed records. Put new content fields inside the envelope. Authorized server jobs use RSAuth's `open_for` and skip accounts set to Only My Devices.
- `habits-core` must not depend on `axum`, `sqlx`, `utoipa`, contracts, database, middleware, logger, or apps (`pnpm boundaries`).
- Services fail with `DomainError` variants carrying human-readable messages; HTTP mapping lives in `habits-middleware` (`HttpError`). Infrastructure failures use `DomainError::internal("<dotted.key>", error)`.
- Wire services in the composition root (`ApiContext::create` / `create_app`), store them in `AppState`, and never construct repositories in handlers.
- Contracts are for the API and the web app; core does not depend on contracts. After changing a contract struct, run `make contracts` and update the Zod schema in `packages/contracts/ts/index.ts` (it must `satisfies` the generated type).
- `apps/web` uses `@habits/contracts` for app data and the pinned `@rsauth/contracts` for accounts. It talks to the API over HTTP.
- `apps/` holds only runnable apps, one folder per platform; shared code lives in `packages/`, and packages never depend on apps (`pnpm boundaries`). Tauri shells keep their files at the folder root: no `src-tauri`.
- Request logs carry the matched route, never the raw path, and error logs carry no request reasons.
- Log with `tracing` macros and dotted keys; no `println!` / `eprintln!` / `dbg!` (Clippy denies them) and no `console.*` outside `apps/web/src/logging.ts` (Biome denies it).
- TypeScript uses alias imports only (no `./` or `../`); Rust uses `crate::` paths (no `super::` outside test modules).
- Follow [DotMCP compatibility](https://github.com/atb00ker/dotmcp/blob/main/development/rules/COMPATIBILITY.md) and the [local migration rule](.claude/rules/migrations.md).
