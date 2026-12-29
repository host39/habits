#!/usr/bin/env bash
# Run a command with an isolated, disposable PostgreSQL cluster for the reporting-role test.
set -euo pipefail

if (( $# == 0 )); then
  printf '%s\n' 'Usage: scripts/with-readonly-fixture.sh command [args...]' >&2
  exit 2
fi

password=$(openssl rand -hex 24)
container=$(POSTGRES_PASSWORD="$password" docker run --detach --rm --publish 127.0.0.1::5432 \
  --env POSTGRES_PASSWORD \
  mirror.gcr.io/library/postgres:18.6@sha256:e3d24f6906d0760bf4da0dae872415391ededefad23fd471c47dc53b0ddf3c42)
trap 'docker stop "$container" >/dev/null' EXIT

ready=false
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ $ready != true ]]; then
  printf '%s\n' 'The reporting-role test database did not start.' >&2
  exit 1
fi

docker exec -i "$container" psql --no-psqlrc --set ON_ERROR_STOP=1 --username postgres <<'SQL'
CREATE DATABASE habits_readonly_test_first;
CREATE DATABASE habits_readonly_test_second;
REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
SQL

address=$(docker port "$container" 5432/tcp)
export HABITS_READONLY_TEST_DATABASE_URL="postgres://postgres:$password@$address/habits_readonly_test_first"
export HABITS_READONLY_TEST_SECOND_DATABASE=habits_readonly_test_second
"$@"
