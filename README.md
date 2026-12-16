<!-- markdownlint-disable MD033 MD041 -->

<div align="center">

<img src="docs/brand/logo/svg/habits-icon.svg" width="88" height="88" alt="" />

# Habits

[![Status](https://img.shields.io/badge/status-planning-lightgrey)](https://github.com/host39/habits/issues)

</div>

Habits is a self-hosted habit tracker. Habits can be daily, a few times a week, or on their own cadence, and every day shows up in a success calendar: done, partly done, missed, or today. It is planned to link with [Taskies](https://github.com/host39/taskies) and [Milestones](https://github.com/host39/milestones), with a web app and Android and iOS clients.

---

## Status

Habits is in early development. The repository contains a starter API, web app, and native shells; the roadmap is in the [issues](https://github.com/host39/habits/issues).

---

## Brand

Logos, icons, colours and social images are in [`docs/brand`](docs/brand/README.md).

---

Started from [Rust Initialization](https://github.com/host39/template-rust-init).

---

## Prerequisites

- Rust stable (see `rust-toolchain.toml`; rustup installs it on first build)
- Node.js 22 (see `.nvmrc`) and pnpm 10
- Docker (for the local Postgres database)
- Make (optional, recommended)
- Optional: [`watchexec`](https://github.com/watchexec/watchexec) (`cargo install --locked watchexec-cli`) to restart the API on change

---

## Quick Start

```bash
make setup          # install, copy .env.local files, start Postgres, migrate + seed
make dev            # Postgres, API on :3000 + web on :4000
```

Open <http://localhost:4000>; the home page calls the API's `/health` endpoint and shows its status. The OpenAPI document is at <http://localhost:3000/doc> and Swagger UI at <http://localhost:3000/ui>.

For a single app:

```bash
make dev-api        # starts Postgres, API only on :3000
make dev-web        # web only on :4000
```

---

## Make Commands

| Command | Description |
| --- | --- |
| `make install` | Install pnpm and Cargo dependencies |
| `make update` | Update dependencies within semver ranges |
| `make update-latest` | Update pnpm dependencies to latest stable; bump Cargo versions in `Cargo.toml` by hand |
| `make setup` | Install, copy env, start DB, migrate, seed |
| `make dev` | Start Postgres, then run API + web in parallel |
| `make dev-api` | Start Postgres, then run the API only |
| `make dev-web` | Run the web dev server only |
| `make migrate` | Apply migrations + readonly grants |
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
| `apps/web` | `@habits/web` | Rsbuild + React Router SPA (minimal placeholder); the UI every Tauri app loads |
| `apps/dap` | `habits-dap` + `@habits/dap` | Tauri 2 shell for Linux, Windows, macOS ([README](./apps/dap/README.md)) |
| `apps/apk` | `habits-apk` + `@habits/apk` | Tauri 2 shell for Android ([README](./apps/apk/README.md)) |
| `apps/ios` | `habits-ios` + `@habits/ios` | Tauri 2 shell for iOS, builds only on macOS ([README](./apps/ios/README.md)) |
| `packages/native` | `habits-native` | Shared Rust for the Tauri shells; root of their own Cargo workspace ([README](./packages/native/README.md)) |
| `packages/core` | `habits-core` | Domain entities, services, ports, shared errors and types |
| `packages/database` | `habits-database` | Postgres pool, env, migrations, seed, sqlx repositories |
| `packages/middleware` | `habits-middleware` | CORS, auth guard (real authentication: rsauth, [ADR-005](./docs/adr/005-authentication-with-rsauth.md)), error handler, request id, request logger |
| `packages/logger` | `habits-logger` | tracing subscriber (readable locally, JSON elsewhere) |
| `packages/contracts` | `habits-contracts` + `@habits/contracts` | Shared DTOs: OpenAPI schemas, TypeScript bindings, Zod schemas |

---

## Environment Variables

See [docs/env.md](./docs/env.md) for the full reference. `make setup` copies `apps/api/.env.sample` to `apps/api/.env.local` and `apps/web/.env.example` to `apps/web/.env.local`.

---

## Documentation

- **Architecture**: [docs/adr/001-domain-driven-design.md](./docs/adr/001-domain-driven-design.md) (layering, dependency rules, adding a domain end to end)
- **Rust backend stack**: [docs/adr/003-rust-backend-stack.md](./docs/adr/003-rust-backend-stack.md)
- **Contracts shared with the web app**: [docs/adr/004-contracts-and-type-sharing.md](./docs/adr/004-contracts-and-type-sharing.md)
- **Migrations and seed**: [docs/adr/002-database-migrations-and-seed.md](./docs/adr/002-database-migrations-and-seed.md)
- **Authentication**: [docs/adr/005-authentication-with-rsauth.md](./docs/adr/005-authentication-with-rsauth.md) (use rsauth, never hand-rolled auth)
- **Environment variables**: [docs/env.md](./docs/env.md)
- **OpenAPI / Swagger**: [docs/openapi.md](./docs/openapi.md)
- **Deployment**: [container](./docs/deployment-container.md) or [AWS Lambda](./docs/deployment-lambda.md)
- **Shared conventions** (what flows from this template to other repos, and how): [docs/template/README.md](https://github.com/host39/template-rust-init/blob/main/docs/template/README.md)
- **Claude Code**: [CLAUDE.md](./CLAUDE.md)
  - **Rules** (auto-applied by path): `.claude/rules/*.md`
  - **Skills** (on demand): `/add-domain`, `/architecture`, `/api-response-patterns`, `/bruno-tests`, `/dotted-error-messages`, `/undraw-illustrations`, `/brand-kit`, `/code-quality`, `/security-check`, `/agent-workflows`, `/feature-conductor`, `/version-bump` in `.claude/skills/`
  - **Hooks**: `.claude/hooks/`, wired in `.claude/settings.json`

---

## License

[PolyForm Noncommercial License 1.0.0](./LICENSE). Noncommercial use, changes, and redistribution are allowed as long as the license terms and the `Required Notice` line travel with the code. Commercial use needs a separate license from the copyright holder.
