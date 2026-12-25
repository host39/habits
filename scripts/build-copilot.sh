#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# The plugin gets randomness from the Copilot SDK rather than browser imports.
export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS='--cfg getrandom_backend="custom"'
cargo build --locked --release --target wasm32-unknown-unknown -p habits-copilot

if [[ $# -gt 0 ]]; then
  mkdir -p "$1"
  cp "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/habits_copilot.wasm" "$1/habits.wasm"
  node scripts/copilot-manifest.mjs "$1"
fi
