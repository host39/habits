// Dependency boundaries between workspace crates, checked by `pnpm boundaries`
// (scripts/boundaries.mjs). Cargo already limits a crate to what its Cargo.toml lists; these
// rules stop the wrong entries from being added there.
//
// `from` is a crate name; `to` lists crates it must not depend on directly (normal or build
// dependencies; dev-dependencies are only compiled for tests and are not checked).
// `only` lists everything a crate may depend on, so a new dependency fails until it is approved.

/** @type {{ forbidden: { name: string, severity: "error" | "warn", comment: string, from: string, to?: string[], only?: string[], optional?: boolean }[] }} */
export default {
  forbidden: [
    {
      name: "core-approved-only",
      severity: "error",
      comment:
        "packages/core may depend on these crates only. Put IO, frameworks and SDKs behind a port in an adapter crate; only the owner approves a new one (.claude/skills/code-quality/ARCHITECTURE.md)",
      from: "habits-core",
      only: ["async-trait", "habits-domain", "serde_json", "thiserror", "uuid"],
    },
    {
      name: "domain-approved-only",
      severity: "error",
      comment:
        "packages/domain may depend on these crates only. Put IO, frameworks and SDKs behind a port in an adapter crate; only the owner approves a new one (.claude/skills/code-quality/ARCHITECTURE.md)",
      from: "habits-domain",
      only: ["jiff", "serde_json", "url"],
    },
    {
      name: "device-approved-only",
      severity: "error",
      comment: "Device queries run on WebAssembly and may use the shared habit rules and vault.",
      from: "habits-device",
      only: ["habits-domain", "rsauth", "serde", "serde_json"],
    },
    {
      name: "vault-binding-only",
      severity: "error",
      comment: "The browser vault crate binds RSAuth without depending on application code.",
      from: "habits-vault",
      only: ["rsauth-vault-wasm"],
    },
    {
      name: "copilot-approved-only",
      severity: "error",
      comment: "The Copilot plugin runs on-device and cannot depend on server infrastructure.",
      from: "habits-copilot",
      only: [
        "copilot-plugin",
        "getrandom",
        "habits-device",
        "rsauth",
        "serde",
        "serde_json",
        "url",
        "zeroize",
      ],
    },
    {
      name: "native-no-apps",
      severity: "error",
      comment:
        "packages/native is shared by the Tauri apps: it must not depend on an app (apps/dca, apps/apk, apps/api)",
      from: "habits-native",
      to: ["habits-dca", "habits-apk", "habits-api"],
      optional: true,
    },
    {
      name: "domain-pure",
      severity: "error",
      comment:
        "packages/domain holds the habit rules for the server and every device: no IO, no other workspace crate, builds for WebAssembly",
      from: "habits-domain",
      to: [
        "habits-api",
        "habits-contracts",
        "habits-core",
        "habits-database",
        "habits-logger",
        "habits-middleware",
        "habits-wasm",
        "axum",
        "hyper",
        "sqlx",
        "tokio",
        "tower",
        "tracing-subscriber",
        "utoipa",
        "wasm-bindgen",
      ],
    },
    {
      name: "wasm-domain-only",
      severity: "error",
      comment:
        "packages/wasm only binds the domain for the browser; the key vault is a module of its own (packages/vault), loaded for encrypted accounts",
      from: "habits-wasm",
      to: ["habits-api", "habits-contracts", "habits-core", "habits-database", "habits-vault"],
    },
    {
      name: "core-no-infrastructure",
      severity: "error",
      comment:
        "packages/core must not depend on database, apps, contracts, or HTTP/database/logging implementations",
      from: "habits-core",
      to: [
        "habits-api",
        "habits-contracts",
        "habits-database",
        "habits-logger",
        "habits-middleware",
        "axum",
        "hyper",
        "sqlx",
        "tower",
        "tower-http",
        "tracing-subscriber",
        "utoipa",
      ],
    },
    {
      name: "database-no-apps",
      severity: "error",
      comment: "packages/database must not depend on apps or HTTP crates",
      from: "habits-database",
      to: ["habits-api", "habits-middleware", "axum", "tower-http", "utoipa"],
    },
    {
      name: "middleware-no-database",
      severity: "error",
      comment: "packages/middleware must not depend on packages/database",
      from: "habits-middleware",
      to: ["habits-database", "sqlx"],
    },
    {
      name: "logger-no-database",
      severity: "error",
      comment: "packages/logger must not depend on packages/database",
      from: "habits-logger",
      to: ["habits-database", "sqlx"],
    },
    {
      name: "contracts-no-infrastructure",
      severity: "error",
      comment: "packages/contracts must stay transport-agnostic (no database, apps, axum, or sqlx)",
      from: "habits-contracts",
      to: ["habits-api", "habits-database", "axum", "sqlx"],
    },
  ],
};
