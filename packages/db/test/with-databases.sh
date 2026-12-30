#!/bin/bash
# Runs a package's tests against SQLite, Postgres 17 and MySQL 8.4. Needs Docker.
# Usage (from a package folder): bash ../db/test/with-databases.sh   (or: pnpm test:db at the repo root)
set -euo pipefail
COMPOSE="$(cd "$(dirname "$0")/../../.." && pwd)/docker/test-databases.compose.yaml"
PROJECT="${PORTALGOO_TEST_PROJECT:-portalgoo-test}"
PG="${PORTALGOO_TEST_PG_PORT:-55432}"; MY="${PORTALGOO_TEST_MYSQL_PORT:-53306}"
export PORTALGOO_TEST_PG_PORT="$PG" PORTALGOO_TEST_MYSQL_PORT="$MY"
docker compose -p "$PROJECT" -f "$COMPOSE" up -d --wait >/dev/null
trap 'docker compose -p "$PROJECT" -f "$COMPOSE" down -v >/dev/null 2>&1' EXIT
status=0
for url in "file::memory:" "postgres://portalgoo:portalgoo@127.0.0.1:$PG/portalgoo" "mysql://portalgoo:portalgoo@127.0.0.1:$MY/portalgoo?allowPublicKeyRetrieval=true"; do
  echo "== ${url%%:*}"
  TEST_DATABASE_URL="$url" pnpm exec vitest run || status=1
done
exit $status
