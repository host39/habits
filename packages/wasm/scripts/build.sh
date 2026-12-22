#!/usr/bin/env bash
# Compiles the habit rules (habits-wasm) and RSAuth's key vault (habits-vault) for the browser and
# writes them with their JavaScript glue to packages/wasm/pkg (git-ignored). The vault is a module
# of its own, which the web app loads only for encrypted accounts. `make tools` installs the
# wasm-bindgen CLI in the version the root Cargo.toml pins.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../../.."

# wasm-bindgen reads the target_features section that `strip = true` would remove.
CARGO_PROFILE_RELEASE_STRIP=false cargo build -q --locked --release \
  --target wasm32-unknown-unknown -p habits-wasm -p habits-vault

out="${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release"
rm -rf packages/wasm/pkg
wasm-bindgen --target web --out-dir packages/wasm/pkg "$out/habits_wasm.wasm"
# `@rsauth/vault` imports its module by this name.
wasm-bindgen --target web --out-dir packages/wasm/pkg --out-name rsauth_vault_wasm \
  "$out/habits_vault.wasm"
