#!/usr/bin/env bash
# Called by test-hosted.mjs after Chrome saves a habit and a completion.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ ! ${COMPOSE_PROJECT_NAME:-} =~ ^habits-ci-[0-9a-f]{16}$ ]]; then
  echo "Restore requires the disposable hosted CI project." >&2
  exit 1
fi

original=(docker compose -p "$COMPOSE_PROJECT_NAME" -f deploy/compose.yml)
restored=(docker compose -p "$COMPOSE_PROJECT_NAME-restore" -f deploy/compose.yml)
dump=$(mktemp "${RUNNER_TEMP:-/tmp}/habits.XXXXXXXX")
trap 'unlink "$dump"' EXIT

"${original[@]}" exec -T postgres pg_dump -U postgres -d habits -Fc > "$dump"
"${restored[@]}" up -d --wait postgres
"${restored[@]}" exec -T postgres \
  pg_restore -U postgres -d habits --exit-on-error --single-transaction < "$dump"
"${restored[@]}" exec -T postgres \
  psql -X -U postgres -d habits -v ON_ERROR_STOP=1 --single-transaction -f - \
  < scripts/revoke-restored-access.sql

# Keep the original URL and deployment keys. Only the restored app may answer the next checks.
"${original[@]}" stop app
"${restored[@]}" up -d --wait
curl --retry 30 --retry-delay 1 --retry-connrefused -fsS -o /dev/null "$AUTH_PUBLIC_URL/health/ready"
