#!/bin/bash
# Runs the postgres and mysql integrations' tests against real Postgres 17 and MySQL 8.4 in throwaway containers.
# Parallel runs set PORTALGOO_TEST_PROJECT, PORTALGOO_TEST_PG_PORT and PORTALGOO_TEST_MYSQL_PORT (see .claude/TEAM.md).
set -euo pipefail
COMPOSE="$(cd "$(dirname "$0")/../../.." && pwd)/docker/test-databases.compose.yaml"
PROJECT="${PORTALGOO_TEST_PROJECT:-portalgoo-test}"
PG="${PORTALGOO_TEST_PG_PORT:-55432}"; MY="${PORTALGOO_TEST_MYSQL_PORT:-53306}"
export PORTALGOO_TEST_PG_PORT="$PG" PORTALGOO_TEST_MYSQL_PORT="$MY"
docker compose -p "$PROJECT" -f "$COMPOSE" up -d --wait >/dev/null
trap 'docker compose -p "$PROJECT" -f "$COMPOSE" down -v >/dev/null 2>&1' EXIT
PORTALGOO_TEST_PG_URL="postgres://portalgoo:portalgoo@127.0.0.1:$PG/portalgoo" \
PORTALGOO_TEST_MYSQL_URL="mysql://root:portalgoo@127.0.0.1:$MY/portalgoo" \
  pnpm exec vitest run postgres mysql
