# Habits: Architecture

These are engineering choices made while building the [idea](./IDEA.md), recorded here as the code stands. The [package map](../README.md#package-map) lists paths, the [ADRs](./adr) hold decisions in full, and the [boundary rules](../boundaries.config.mjs) enforce dependency direction.

## Priorities

1. **A trustworthy history.** Completions are never duplicated or lost, since every figure is derived from them.
2. **Works alone.** No account, server or other app is needed to track.
3. **Private accounts.** Hosted content is sealed before it leaves the device.
4. **One set of habit rules.** Server and devices compute alike.

## Constraints

[Architecture rules](../.claude/skills/code-quality/ARCHITECTURE.md) and [platform scope](../.claude/skills/ship-change/PLATFORMS.md). Habit rules live only in `habits-domain`, which does no IO and takes the day as an argument.

## Context

A person uses the web app, standalone or signed in to a hosted server, or the Linux or Android app, which keeps data on the device. The shell also targets Windows and macOS. The server uses PostgreSQL and RSAuth's sign-in services. A Milestones client can read habit summaries, AI apps can connect to a read-only MCP endpoint, and the [Copilot plugin](./copilot.md) reads on the person's device.

## Domain Model

| Record | Rules |
| --- | --- |
| Habit | Name, group, archived state, dated schedule revisions, goal, reminders and links |
| Completion | Belongs to a habit, with its assigned local day and recording time |

Totals, streaks, percentages and due dates are recalculated from these records ([statistics](./product/metrics.md)). A schedule change applies from its effective date and leaves earlier days alone.

## Apps and Packages

| App | Purpose and why it is separate | Workspace dependencies |
| --- | --- | --- |
| `apps/api` | axum server and composition root, serves the web app | contracts, core, database, device, logger, middleware, RSAuth |
| `apps/web` | React UI for the browser and shells | contracts, wasm, RSAuth web packages |
| `apps/dca`, `apps/apk` | Tauri shells with their own toolchain | native |
| `apps/copilot` | Read-only tools as a Copilot WebAssembly plugin | device, RSAuth, plugin kit |

| Package | Purpose and why it is separate | Workspace dependencies |
| --- | --- | --- |
| `domain` | Habit rules for server and devices | none |
| `device` | Habit queries and tools shared by devices and server jobs | domain, RSAuth |
| `core` | Server services and ports | domain |
| `database` | SQL, migrations, repositories | core, domain, logger, RSAuth |
| `contracts` | API shapes in Rust, TypeScript and Zod | none |
| `middleware` | Auth guard, error mapping, request concerns | contracts, core, RSAuth |
| `logger` | Tracing subscriber | core |
| `wasm` | Browser binding of the engine | device |
| `vault` | RSAuth's key vault module, loaded only for encrypted accounts | RSAuth |
| `native` | Shared Tauri setup, in its own Cargo workspace | none |

## Data

- Standalone data stays on the device. JSON export and import back it up and restore it ([status](../README.md#status)).
- The server stores sealed habit and completion records beside ids, revisions and times ([server data](./server-data.md)). Deletions are tombstones.
- Sync refuses a change whose base revision is stale and never resolves it by timestamp ([API](./openapi.md#authentication-and-records)).
- Database backup and restore are in the [deployment guide](./deployment-container.md#backup-and-restore). The server key is kept apart from the database.

## Interfaces

- `POST /api/v1/sync` for sealed records, read-only habit routes for Milestones, and `POST /api/v1/mcp` with a separate read-only credential ([API](./openapi.md)).
- RSAuth handles setup, sign-in, sessions and vaults ([ADR-005](./adr/005-authentication-with-rsauth.md), [ADR-006](./adr/006-end-to-end-encryption.md)). For accounts that permit server access, the MCP and Milestones routes open the account through RSAuth.
- Issue #99 plans the Taskies connection for encrypted accounts.

## Shared Concerns

- **Security and privacy.** Sealed records, ownership checks and browser policies. Request logs carry the matched route, never the raw path.
- **Logs and errors.** `tracing` with dotted keys. `DomainError` maps to HTTP in middleware.
- **Tests.** Rust and TypeScript tests, PostgreSQL and Bruno tests, browser and Android emulator checks.
- **Offline.** The [web app installs](./pwa.md) and starts without a connection, and never caches account answers in its worker.

## Deployment

One image serves the web app and API with PostgreSQL, run by the [Compose guide](./deployment-container.md). Desktop and Android builds are unsigned or debug-signed.

## Decisions

Checked against the repository on 2026-12-29. Versions and support status were not checked on the web.

| No. | Choice and reason | Rejected | Record |
| --- | --- | --- | --- |
| 1 | Layered core with ports | See record | [ADR-001](./adr/001-domain-driven-design.md) |
| 2 | Rust, axum, sqlx and PostgreSQL | See record | [ADR-003](./adr/003-rust-backend-stack.md) |
| 3 | RSAuth for accounts | See record | [ADR-005](./adr/005-authentication-with-rsauth.md) |
| 4 | Every hosted record sealed, with server access as a per-account choice | See record | [ADR-006](./adr/006-end-to-end-encryption.md) |

## Risks

- The Taskies link is unverified against a working client, so replay and undo need a paired test (#99).
- Browser storage can be cleared, so standalone users need exports.
- Sync cannot prove that a server returned every record ([ADR-006](./adr/006-end-to-end-encryption.md#what-the-server-sees)).
