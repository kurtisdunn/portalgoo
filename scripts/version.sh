#!/bin/bash
# Prepares a release: sets the version everywhere and turns CHANGELOG.md's "Unreleased" section into that version.
#   scripts/version.sh 0.3.0        then review, commit, and tag (the script prints the commands)
#   scripts/version.sh 0.3.0-rc.1   a pre-release: published as one, never tagged latest
# One version for the whole project: apps/web/package.json (the app reads it), agent/VERSION (the agent's build), and
# the copies in agent/main.go and apps/web/src/lib/server/agent-install.ts.
set -euo pipefail
cd "$(dirname "$0")/.."

NEW="${1:-}"
[[ "$NEW" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "Usage: $0 <major.minor.patch[-pre]>" >&2; exit 2; }
git rev-parse -q --verify "refs/tags/v$NEW" >/dev/null && { echo "v$NEW is already tagged." >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Commit or stash your changes first, so the release commit holds only the version." >&2; exit 1; }
grep -q '^## \[Unreleased\]' CHANGELOG.md || { echo "CHANGELOG.md has no '## [Unreleased]' section." >&2; exit 1; }
BODY=$(awk '/^## \[Unreleased\]/{f=1;next} /^## \[/{f=0} f' CHANGELOG.md | grep -v '^[[:space:]]*$' || true)
[ -n "$BODY" ] || { echo "The Unreleased section is empty. Write down what changed first." >&2; exit 1; }

node -e '
  const fs = require("fs"), p = "apps/web/package.json", j = JSON.parse(fs.readFileSync(p, "utf8"));
  j.version = process.argv[1]; fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
' "$NEW"
printf '%s\n' "$NEW" > agent/VERSION
# The two places that repeat it (tests check both): the agent's built-in default and the archives Settings links to.
sed -i.bak -E "s/^var version = \"[^\"]*\"/var version = \"$NEW\"/" agent/main.go && rm agent/main.go.bak
sed -i.bak -E "s/^export const AGENT_VERSION = '[^']*'/export const AGENT_VERSION = '$NEW'/" apps/web/src/lib/server/agent-install.ts && rm apps/web/src/lib/server/agent-install.ts.bak

TODAY=$(date +%Y-%m-%d)
# "## [Unreleased]" stays, empty, above the new "## [x.y.z] - date", which takes what was under it.
awk -v v="$NEW" -v d="$TODAY" '
  /^## \[Unreleased\]/ { print; print ""; print "## [" v "] - " d; next }
  { print }
' CHANGELOG.md > CHANGELOG.md.tmp && mv CHANGELOG.md.tmp CHANGELOG.md

echo "Set $NEW in apps/web/package.json, agent/VERSION, agent/main.go, agent-install.ts and CHANGELOG.md. Check the diff, then:"
echo "  git commit -am 'Release $NEW' && git tag -a v$NEW -m 'Portalgoo $NEW' && git push && git push origin v$NEW"
