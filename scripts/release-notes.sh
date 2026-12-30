#!/bin/bash
# Prints one version's section of CHANGELOG.md, for the release page:  scripts/release-notes.sh 0.3.0
set -euo pipefail
cd "$(dirname "$0")/.."
V="${1#v}"
NOTES=$(awk -v v="$V" '$0 ~ "^## \\[" v "\\]" {f=1; next} /^## \[/ {f=0} f' CHANGELOG.md)
[ -n "$(printf '%s' "$NOTES" | tr -d '[:space:]')" ] || { echo "CHANGELOG.md has no section for $V." >&2; exit 1; }
printf '%s\n' "$NOTES" | sed -e '/./,$!d'
