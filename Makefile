.PHONY: help install update update-latest setup dev dev-api dev-web run-api migrate seed migrations contracts wasm tools test audit check build clean

.DEFAULT_GOAL := help

API_ENV := apps/api/.env.local
WITH_API_ENV := bash scripts/with-env.sh $(API_ENV)
CONTRACTS_TS := packages/contracts/ts/generated
# The wasm-bindgen CLI must match the crate version pinned in Cargo.toml.
WASM_BINDGEN := $(shell sed -n 's/^wasm-bindgen = "=\(.*\)"/\1/p' Cargo.toml)

help:
	@echo "Targets:"
	@echo "  install        Install pnpm and Cargo dependencies"
	@echo "  update         Update dependencies within semver ranges"
	@echo "  update-latest  Update pnpm dependencies to latest stable (Cargo: see README)"
	@echo "  setup          Install, copy env, start Postgres, migrate, seed"
	@echo "  dev            Start Postgres, then run API (:3000) + web (:4000)"
	@echo "  dev-api        Start Postgres, then run the API only"
	@echo "  dev-web        Run the web dev server only"
	@echo "  migrate        Apply migrations + readonly grants"
	@echo "  seed           Apply local SQL seed files"
	@echo "  migrations     Scaffold a migration pair (name=<name>)"
	@echo "  contracts      Regenerate TypeScript bindings from Rust contracts"
	@echo "  wasm           Build the habit rules and the key vault to WebAssembly for the web app"
	@echo "  tools          Install the wasm32 target and the matching wasm-bindgen CLI"
	@echo "  test           Rust and TypeScript unit tests"
	@echo "  audit          Dependency advisories, licenses, and sources (needs cargo-deny and the network)"
	@echo "  check          Format, lint, type-check, test, and check dependency boundaries"
	@echo "  build          Release API binaries + production web bundle"
	@if [ -f native.mk ]; then \
		echo "  desktop        Build the Linux desktop app (.deb, AppImage) into packages/native/target"; \
		echo "  apk            Build the Android debug APK (needs the Android SDK and NDK, apps/apk/README.md)"; \
		echo "  ipa            Build the unsigned iPhone app (needs macOS and Xcode, apps/ios/README.md)"; \
		echo "  native-check   rustfmt, clippy, and tests of the Tauri apps (needs WebKitGTK)"; \
		echo "  dev-desktop    Run the desktop app against the web dev server (:4000)"; \
	fi
	@echo "  clean          Wipe build output, dependencies, and the database volume"

install:
	pnpm install
	cargo fetch
	$(MAKE) --no-print-directory wasm

update:
	pnpm update
	cargo update

update-latest:
	pnpm update-latest
	cargo update

setup: install
	bash scripts/setup-env.sh
	pnpm db:start
	$(MAKE) --no-print-directory migrate
	$(MAKE) --no-print-directory seed

dev:
	pnpm db:start
	$(MAKE) --no-print-directory -j 2 run-api dev-web

dev-api:
	pnpm db:start
	$(MAKE) --no-print-directory run-api

dev-web:
	pnpm --filter @habits/web dev

run-api:
	bash scripts/dev-api.sh

migrate:
	$(WITH_API_ENV) cargo run -q -p habits-database --bin migrate

seed:
	$(WITH_API_ENV) cargo run -q -p habits-database --bin seed

migrations:
	bash packages/database/scripts/generate-migration.sh $(name)

contracts:
	rm -rf $(CONTRACTS_TS)
	cargo test -q -p habits-contracts export_bindings

wasm:
	pnpm --filter @habits/wasm build

tools:
	rustup target add wasm32-unknown-unknown
	cargo install wasm-bindgen-cli --version $(WASM_BINDGEN) --locked

test: wasm
	cargo test --workspace
	pnpm test

check: wasm
	cargo fmt --all
	pnpm check:fix:all
	pnpm check:markdown:fix
	cargo clippy --workspace --all-targets --all-features -- -D warnings
	cargo clippy -p habits-api --all-targets --no-default-features -- -D warnings
	bash scripts/lint-rust-imports.sh
	pnpm type-check
	$(MAKE) --no-print-directory test
	pnpm boundaries

# The Security workflow runs the same checks; `deny.toml` holds the rules.
audit:
	@command -v cargo-deny >/dev/null || (echo "Install cargo-deny first: cargo install --locked cargo-deny" && false)
	cargo deny --all-features check
	@if [ -f packages/native/Cargo.toml ]; then \
		cargo deny --all-features --manifest-path packages/native/Cargo.toml check; \
	fi
	pnpm audit --prod

build:
	cargo build --release -p habits-api -p habits-database
	$(MAKE) --no-print-directory wasm
	pnpm --filter @habits/web build

clean:
	docker compose down -v
	cargo clean
	find . -name node_modules -type d -prune -exec rm -rf {} +
	find . \( -name dist -o -name out -o -name .run \) -type d -prune -exec rm -rf {} +

# Desktop and mobile apps (optional).
-include native.mk
