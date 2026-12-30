#!/bin/bash
# Every check, in the order a reviewer would run them. Run it before pushing; .github/workflows/ci.yaml runs it too.
#   scripts/ci.sh          typecheck, lint, unit tests, generated files up to date
#   DB=1 scripts/ci.sh     also the database suites on SQLite, Postgres 17 and MySQL 8.4 (needs Docker)
#   GO=1 scripts/ci.sh     also the agent's Go tests, and its build with Go 1.20 for the legacy macOS target
set -euo pipefail
cd "$(dirname "$0")/.."
step() { printf '\n== %s\n' "$*"; }

step install;      pnpm install --frozen-lockfile
step typecheck;    pnpm typecheck
step lint;         pnpm lint
step test;         pnpm test
step "config reference"; pnpm exec tsx scripts/config-docs.mts --check
step "plugin list"; pnpm exec tsx scripts/plugins.mts --check
step "doc links";     pnpm exec tsx scripts/check-doc-links.mts
step "JSON schemas"
tmp=$(mktemp -d); pnpm -s portalgoo schema "$tmp" >/dev/null
diff -r "$tmp" docs/schema >/dev/null || { echo "docs/schema is out of date. Run: pnpm portalgoo schema" >&2; exit 1; }
rm -rf "$tmp"; echo "docs/schema is up to date."
if [ "${DB:-0}" = 1 ]; then step "database suites"; pnpm test:db; fi
if [ "${GO:-0}" = 1 ]; then
  step "agent (Go)"
  (cd agent && go vet ./... && go test ./...)
  GO120="${GO120:-$(command -v go1.20.14 || echo "$HOME/go/bin/go1.20.14")}"
  (cd agent && GOTOOLCHAIN=local GOOS=darwin GOARCH=amd64 CGO_ENABLED=0 "$GO120" build -o /dev/null .)
fi
step done
