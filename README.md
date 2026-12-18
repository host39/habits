<!-- markdownlint-disable MD033 MD041 -->

<div align="center">

<img src="docs/brand/logo/svg/habits-icon.svg" width="88" height="88" alt="" />

# Habits

[![Status](https://img.shields.io/badge/status-in%20development-47735c)](https://github.com/host39/habits/issues)

</div>

Habits tracks daily routines, selected weekdays, repeating intervals and flexible weekly goals. The web interface and Tauri v2 shells share the same calendar and [statistics](docs/product/metrics.md).

---

## Status

The standalone web and native apps store habits and settings on the device. Use Settings to download completion events as CSV or a profile as JSON before clearing site data. Reminders appear while Habits is open. The hosted web app uses RSAuth sign-in and stores account records in PostgreSQL. See the [roadmap](docs/roadmap.md) for Taskies and Milestones integrations.

---

## Brand

Logos, icons, colours and social images are in [`docs/brand`](docs/brand/README.md).

---

Started from [Rust Initialization](https://github.com/atb00ker/template-rust-init).

---

## Prerequisites

- Rust stable (see `rust-toolchain.toml`; rustup installs it on first build)
- Node.js 22 (see `.nvmrc`) and pnpm 10
- Docker (for the local Postgres database)
- Make (optional, recommended)
- Optional: [`watchexec`](https://github.com/watchexec/watchexec) (`cargo install --locked watchexec-cli`) to restart the API on change

---

## Self-Hosting

The [Docker Compose guide](docs/deployment-container.md) covers installation, first administrator setup, upgrades, backup and restore.

## Quick Start

Run the standalone frontend with Node.js 22 and pnpm 10.

```bash
pnpm install --frozen-lockfile
make dev-web
```

Open <http://localhost:4000> and choose **New Habit**. The frontend runs independently of Postgres and the API.

For the separate development stack, use `make setup` and `make dev`. API info is at <http://localhost:3000/api> and OpenAPI JSON is at <http://localhost:3000/doc>.

---

## Make Commands

| Command | Description |
| --- | --- |
| `make install` | Install pnpm and Cargo dependencies |
| `make update` | Update dependencies within semver ranges |
| `make update-latest` | Update pnpm dependencies to latest stable; bump Cargo versions in `Cargo.toml` by hand |
| `make setup` | Install, generate local env and auth secrets, start DB, migrate, seed |
| `make dev` | Start Postgres, then run API + web in parallel |
| `make dev-api` | Start Postgres, then run the API only |
| `make dev-web` | Run the web dev server only |
| `make migrate` | Apply RSAuth and Habits migrations, then readonly grants |
| `make seed` | Apply local SQL seed files |
| `make migrations` | Scaffold a migration pair (`name=create_widgets`) |
| `make contracts` | Regenerate TypeScript bindings from the Rust contracts |
| `pnpm db:stop` / `pnpm db:reset` | Stop or reset the Postgres container |
| `make test` | Rust and TypeScript unit tests |
| `make test-db` | Tests that need Postgres |
| `make test-bruno` | Bruno API tests |
| `make lint` | rustfmt, Clippy, Rust import paths, Biome, markdownlint |
| `make format` | Auto-fix lint and format |
| `make type-check` | `cargo check` + TypeScript across the workspace |
| `make boundaries` | Enforce crate dependency rules |
| `make check` | format + lint + type-check + test + boundaries |
| `make ci` | Same checks without writes, plus contract drift |
| `make build` | Release binaries + production web bundle |
| `make desktop` | Linux desktop app (`.deb`, AppImage) into `packages/native/target/release/bundle/` (needs WebKitGTK) |
| `make apk` | Android debug APK (needs the Android SDK, the NDK in `NDK_HOME`, and Java 21) |
| `make native-check` | rustfmt, Clippy, and tests of the Tauri apps and `packages/native` |
| `make dev-desktop` | Web dev server (:4000) plus the desktop app around it |
| `make clean` | Wipe build output, dependencies, and the database volume |

After `make update` or `make update-latest`, run `make check` to catch breaking changes.

---

## Package Map

| Path | Package | Responsibility |
| --- | --- | --- |
| `apps/api` | `habits-api` | axum HTTP adapter; composition root, OpenAPI routes, server and Lambda entrypoints |
| `apps/web` | `@habits/web` | Responsive React frontend shared by the browser and Tauri apps |
| `apps/dap` | `habits-dap` + `@habits/dap` | Tauri 2 shell for Linux, Windows, macOS ([README](./apps/dap/README.md)) |
| `apps/apk` | `habits-apk` + `@habits/apk` | Tauri 2 shell for Android ([README](./apps/apk/README.md)) |
| `apps/ios` | `habits-ios` + `@habits/ios` | Tauri 2 shell for iOS, builds only on macOS ([README](./apps/ios/README.md)) |
| `packages/native` | `habits-native` | Shared Rust for the Tauri shells; root of their own Cargo workspace ([README](./packages/native/README.md)) |
| `packages/core` | `habits-core` | Domain entities, services, ports, shared errors and types |
| `packages/database` | `habits-database` | Postgres pool, env, migrations, seed, sqlx repositories |
| `packages/middleware` | `habits-middleware` | CORS, RSAuth integration, error handler, request ID and request logger |
| `packages/logger` | `habits-logger` | tracing subscriber (readable locally, JSON elsewhere) |
| `packages/contracts` | `habits-contracts` + `@habits/contracts` | Shared DTOs: OpenAPI schemas, TypeScript bindings, Zod schemas |

---

## Environment Variables

See [docs/env.md](./docs/env.md) for the full reference. `make setup` generates the required auth secrets when creating `apps/api/.env.local` and copies `apps/web/.env.example` to `apps/web/.env.local` if missing.

---

## Documentation

- **Architecture**: [docs/adr/001-domain-driven-design.md](./docs/adr/001-domain-driven-design.md) (layering, dependency rules, adding a domain end to end)
- **Rust backend stack**: [docs/adr/003-rust-backend-stack.md](./docs/adr/003-rust-backend-stack.md)
- **Contracts shared with the web app**: [docs/adr/004-contracts-and-type-sharing.md](./docs/adr/004-contracts-and-type-sharing.md)
- **Migrations and seed**: [docs/adr/002-database-migrations-and-seed.md](./docs/adr/002-database-migrations-and-seed.md)
- **Authentication**: [docs/adr/005-authentication-with-rsauth.md](./docs/adr/005-authentication-with-rsauth.md) (RSAuth OPAQUE)
- **Environment variables**: [docs/env.md](./docs/env.md)
- **OpenAPI and API Routes**: [docs/openapi.md](./docs/openapi.md)
- **Deployment**: [container](./docs/deployment-container.md) or [AWS Lambda](./docs/deployment-lambda.md)
- **Shared conventions** (what flows from this template to other repos, and how): [docs/template/README.md](https://github.com/atb00ker/template-rust-init/blob/main/docs/template/README.md)
- **Claude Code**: [CLAUDE.md](./CLAUDE.md)
  - **Rules** (auto-applied by path): `.claude/rules/*.md`
  - **Skills** (on demand): `/add-domain`, `/architecture`, `/api-response-patterns`, `/bruno-tests`, `/dotted-error-messages`, `/undraw-illustrations`, `/brand-kit`, `/code-quality`, `/security-check`, `/agent-workflows`, `/feature-conductor`, `/version-bump` in `.claude/skills/`
  - **Hooks**: `.claude/hooks/`, wired in `.claude/settings.json`

---

## License

[PolyForm Noncommercial License 1.0.0](./LICENSE). Noncommercial use, changes, and redistribution are allowed as long as the license terms and the `Required Notice` line travel with the code. Commercial use needs a separate license from the copyright holder.
