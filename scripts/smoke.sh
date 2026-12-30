#!/bin/bash
# Starts an image on an empty config and database and checks it answers:  scripts/smoke.sh portalgoo:latest
set -euo pipefail
IMAGE="${1:?Usage: $0 <image>}"
NAME="portalgoo-smoke-$$" PORT="${PORT:-3998}" URL="http://127.0.0.1:${PORT:-3998}"
trap 'docker rm -fv "$NAME" >/dev/null 2>&1 || true' EXIT
KEY=$(docker run --rm "$IMAGE" portalgoo generate-key | tail -1)
docker run -d --name "$NAME" -p "127.0.0.1:$PORT:3000" -e PORTALGOO_SECRET_KEY="$KEY" -e PORTALGOO_PUBLIC_URL="$URL" "$IMAGE" >/dev/null
for _ in $(seq 1 60); do curl -fsS "$URL/api/health" >/dev/null 2>&1 && break; sleep 1; done

expect() { # path status
  local got; got=$(curl -s -o /dev/null -w '%{http_code}' "$URL$1")
  [ "$got" = "$2" ] || { echo "$1 answered $got, expected $2" >&2; docker logs "$NAME" >&2; exit 1; }
  echo "$1 $got"
}
expect /api/health 200
expect /setup 200
expect / 307
expect /api/hosts 401
expect /api/status.json 401
