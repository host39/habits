#!/usr/bin/env bash
# First-run development configuration only. Never rotate an existing installation's keys.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
file=apps/api/.env.local
[[ ! -e "$file" ]] || exit 0
setup=$(cargo run --locked -q -p habits-api --bin opaque-setup)
[[ -n "$setup" ]]
tmp=$(mktemp apps/api/.env.XXXXXXXX.local)
trap 'rm -f "$tmp"' EXIT
{
  grep -vE '^AUTH_(ENCRYPTION_KEY|SETUP_TOKEN|OPAQUE_SETUP)=' apps/api/.env.sample
  node -e 'const {randomBytes}=require("node:crypto"); for(const name of ["AUTH_ENCRYPTION_KEY","AUTH_SETUP_TOKEN"]) console.log(name+"="+randomBytes(32).toString("base64url"))'
  printf 'AUTH_OPAQUE_SETUP=%s\n' "$setup"
} > "$tmp"
ln "$tmp" "$file"
