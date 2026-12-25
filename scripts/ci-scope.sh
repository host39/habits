#!/usr/bin/env bash
# Only skip checks for positively identified paths. Include both sides of renames.
set -eu

classify() (
  case "$1" in
    push|pull_request) ;;
    *) return 1 ;;
  esac
  [[ "$2" =~ ^[0-9a-f]{40}$ ]] || return 1
  git merge-base --is-ancestor "$2" HEAD 2>/dev/null || return 1

  paths=$(mktemp) || return 1
  trap 'rm -f -- "$paths"' EXIT
  git diff --no-renames --name-only -z "$2" HEAD -- > "$paths" || return 1
  [[ -s "$paths" ]] || return 1
  rust=false web=false markdown=false image=false
  while IFS= read -r -d '' path; do
    case "$path" in
      *.md) markdown=true ;;
      apps/api/Dockerfile|.dockerignore|deploy/compose.yml|apps/api/src/bin/*|packages/database/migrations/*|\
      Cargo.lock|Cargo.toml|rust-toolchain.toml|.cargo/*|apps/api/Cargo.toml|packages/*/Cargo.toml)
        rust=true image=true
        case "$path" in
          # The web app runs these as WebAssembly, or shares their types.
          packages/contracts/*|packages/device/*|packages/domain/*|packages/vault/*|packages/wasm/*|\
          Cargo.lock|Cargo.toml|rust-toolchain.toml|.cargo/*) web=true ;;
        esac ;;
      apps/web/*|scripts/mobile/*) web=true ;;
      apps/copilot/*|scripts/build-copilot.sh|scripts/copilot-manifest.mjs) rust=true ;;
      # The Tauri shells have their own build in `native.yml`; the root checks lint their files.
      apps/apk/*|apps/dca/*|packages/native/*) rust=true web=true ;;
      apps/api/*|packages/core/*|packages/database/*|packages/logger/*|packages/middleware/*)
        rust=true ;;
      rustfmt.toml) rust=true ;;
      packages/contracts/*|packages/device/*|packages/domain/*|packages/vault/*|packages/wasm/*) rust=true web=true ;;
      *) return 1 ;;
    esac
  done < "$paths"
  printf 'rust=%s\nweb=%s\nmarkdown=%s\nimage=%s\n' "$rust" "$web" "$markdown" "$image"
)

classify "${1-}" "${2-}" || printf 'rust=true\nweb=true\nmarkdown=true\nimage=true\n'
