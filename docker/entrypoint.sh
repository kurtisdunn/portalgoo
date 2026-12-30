#!/bin/sh
# Starts the web server and the worker. If either stops, the other is stopped too and the container exits, so the
# restart policy brings both back together.
set -u
# A command ("docker run portalgoo portalgoo generate-key") runs instead of the servers.
if [ $# -gt 0 ]; then exec "$@"; fi
# Installs from before the rename (Hangar, up to 0.4.0): stop and say what to rename, rather than start as if new.
OLD=""
VARS=$(env | sed -n 's/^\(HANGAR_[A-Za-z0-9_]*\)=.*/\1/p' | tr '\n' ' ')
[ -n "$VARS" ] && OLD="$OLD
  - environment: rename HANGAR_* to PORTALGOO_* (${VARS% })"
for ext in yaml yml json; do
  [ -e "/config/hangar.$ext" ] && OLD="$OLD
  - config: rename hangar.$ext to portalgoo.$ext"
done
if [ "${DATABASE_URL:-}" = file:/data/portalgoo.db ] && [ -e /data/hangar.db ] && [ ! -e /data/portalgoo.db ]; then
  OLD="$OLD
  - data: rename hangar.db to portalgoo.db (with hangar.db-wal and hangar.db-shm, if they are there)"
fi
if [ -n "$OLD" ]; then
  echo "portalgoo: Hangar is now called Portalgoo. Before it can start:$OLD" >&2
  exit 1
fi
if [ -z "$(ls -A /config 2>/dev/null)" ] && [ -w /config ]; then
  cp -r /app/config.starter/. /config/ && echo "portalgoo: /config was empty; started an empty config (the setup wizard fills it)"
fi
# Docker on Linux creates a missing ./data as root, and this runs as UID 1000. Say so, rather than fail to open the database.
if [ "${DATABASE_URL:-}" = file:/data/portalgoo.db ] && [ ! -w /data ]; then
  echo "portalgoo: can't write to /data (running as UID $(id -u)). On the Docker host, in the folder with compose.yaml:
  sudo chown -R $(id -u):$(id -g) config data
then start it again." >&2
  exit 1
fi
node /app/apps/web/server.js &
WEB=$!
node /app/apps/web/worker.mjs &
WORKER=$!
stop() { kill -TERM "$WEB" "$WORKER" 2>/dev/null; wait "$WEB" "$WORKER" 2>/dev/null; exit 0; }
trap stop TERM INT
while kill -0 "$WEB" 2>/dev/null && kill -0 "$WORKER" 2>/dev/null; do sleep 2; done
echo "portalgoo: a process stopped; shutting down" >&2
kill -TERM "$WEB" "$WORKER" 2>/dev/null
wait "$WEB" "$WORKER" 2>/dev/null
exit 1
