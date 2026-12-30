#!/bin/sh
# Installs portalgoo-agent as a launchd daemon on macOS (SPEC.md "Install").
#
#   sudo ./install-macos.sh --server https://portalgoo.example.home --token hgr_ag_...
#
# Options:
#   --server URL     Portalgoo's address (required unless the config already has one)
#   --token TOKEN    the host's token from Settings > Machines (required unless the config already has one)
#   --ca FILE        a private CA certificate to trust; copied next to the config
#   --binary FILE    the agent binary (default: picked from the files next to this script, see below)
#   --no-start       install, but don't load the daemon
#   --uninstall      unload and remove the daemon, binary and config
#
# The binary is chosen for this Mac: portalgoo-agent-darwin-arm64 or -darwin-amd64 on macOS 13 and later, and
# portalgoo-agent-darwin-amd64-legacy (built with Go 1.20) on macOS 10.13 to 12 (Apple Silicon on 11 or 12 runs it
# under Rosetta). Setting PORTALGOO_INSTALL_ROOT installs under that folder and skips launchctl (for testing).
set -eu

ROOT="${PORTALGOO_INSTALL_ROOT:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SERVER="" TOKEN="" CA="" BINARY="" START=1 UNINSTALL=0
LABEL=dev.portalgoo.agent
die() { echo "portalgoo-agent install: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="${2:-}"; shift 2 ;;
    --token) TOKEN="${2:-}"; shift 2 ;;
    --ca) CA="${2:-}"; shift 2 ;;
    --binary) BINARY="${2:-}"; shift 2 ;;
    --no-start) START=0; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done

BIN="$ROOT/usr/local/bin/portalgoo-agent"
DIR="$ROOT/Library/Application Support/portalgoo-agent"
CONF="$DIR/config.yaml"
PLIST="$ROOT/Library/LaunchDaemons/$LABEL.plist"
launchd() { [ -z "$ROOT" ]; }

if [ -z "$ROOT" ] && [ "$(id -u)" != 0 ]; then die "run as root (sudo)"; fi

if [ "$UNINSTALL" = 1 ]; then
  if launchd; then launchctl bootout "system/$LABEL" 2>/dev/null || true; fi
  rm -f "$PLIST" "$BIN"
  rm -rf "$DIR"
  echo "portalgoo-agent removed."
  exit 0
fi

pick() { # the binary for this Mac
  ver="${PORTALGOO_MACOS_VERSION:-$(sw_vers -productVersion)}"
  major="${ver%%.*}"
  [ "$major" = 10 ] && major=0
  arch="${PORTALGOO_MACOS_ARCH:-$(uname -m)}"
  if [ "$major" -ge 13 ]; then
    if [ "$arch" = arm64 ]; then echo portalgoo-agent-darwin-arm64; else echo portalgoo-agent-darwin-amd64; fi
  else
    echo portalgoo-agent-darwin-amd64-legacy
  fi
}
if [ -z "$BINARY" ]; then
  name="$(pick)"
  for f in "$HERE/$name" "$HERE/../bin/$name"; do
    if [ -f "$f" ]; then BINARY="$f"; break; fi
  done
  [ -n "$BINARY" ] || die "can't find $name next to this script; pass --binary"
fi
[ -f "$BINARY" ] || die "no such file: $BINARY"

case "$TOKEN" in ""|hgr_ag_????????????????????????????????*) ;; *) die "the token should start with hgr_ag_ (Settings > Machines)" ;; esac
case "$SERVER" in ""|http://*|https://*) ;; *) die "--server must start with http:// or https://" ;; esac
if [ ! -f "$CONF" ] && { [ -z "$SERVER" ] || [ -z "$TOKEN" ]; }; then die "--server and --token are needed for a new install"; fi

mkdir -p "$(dirname "$BIN")" "$DIR" "$(dirname "$PLIST")"
cp "$BINARY" "$BIN.new" && chmod 0755 "$BIN.new" && mv "$BIN.new" "$BIN"
# Downloaded files carry a quarantine flag that stops launchd running them.
xattr -d com.apple.quarantine "$BIN" 2>/dev/null || true

umask 077
if [ ! -f "$CONF" ]; then
  if [ -f "$HERE/config.example.yaml" ]; then cp "$HERE/config.example.yaml" "$CONF"
  else printf 'server: x\ntoken: x\n' > "$CONF"; fi
fi
set_key() {
  tmp="$CONF.tmp"
  if grep -q "^$1:" "$CONF"; then
    awk -v k="$1" -v v="$2" 'index($0, k":") == 1 { print k ": " v; next } { print }' "$CONF" > "$tmp"
  else
    cat "$CONF" > "$tmp"; printf '%s: %s\n' "$1" "$2" >> "$tmp"
  fi
  mv "$tmp" "$CONF"
}
[ -n "$SERVER" ] && set_key server "${SERVER%/}"
[ -n "$TOKEN" ] && set_key token "$TOKEN"
if [ -n "$CA" ]; then
  cp "$CA" "$DIR/ca.crt"; chmod 0644 "$DIR/ca.crt"
  set_key caFile "/Library/Application Support/portalgoo-agent/ca.crt"
fi
chmod 0600 "$CONF"
umask 022

SRC="$HERE/$LABEL.plist"
[ -f "$SRC" ] || SRC="$HERE/../packaging/$LABEL.plist"
[ -f "$SRC" ] || die "can't find $LABEL.plist next to this script"
cp "$SRC" "$PLIST" && chmod 0644 "$PLIST"

"$BIN" -version
if launchd && [ "$START" = 1 ]; then
  launchctl bootout "system/$LABEL" 2>/dev/null || true
  # bootout returns before the job is gone; bootstrap fails with "5: Input/output error" until it is.
  for _ in 1 2 3 4 5 6 7 8 9 10; do launchctl print "system/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
  ok=0
  for _ in 1 2 3 4 5; do launchctl bootstrap system "$PLIST" 2>/dev/null && { ok=1; break; }; sleep 1; done
  [ "$ok" = 1 ] || die "launchctl bootstrap failed; run: sudo launchctl bootstrap system $PLIST"
  echo "portalgoo-agent is running. Logs: log show --last 1h --predicate 'process == \"portalgoo-agent\"'"
else
  echo "portalgoo-agent installed (not started)."
fi
