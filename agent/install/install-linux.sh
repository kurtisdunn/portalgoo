#!/bin/sh
# Installs portalgoo-agent as a systemd service (SPEC.md "Install").
#
#   sudo ./install-linux.sh --server https://portalgoo.example.home --token hgr_ag_...
#
# Options:
#   --server URL     Portalgoo's address (required unless the config already has one)
#   --token TOKEN    the host's token from Settings > Machines (required unless the config already has one)
#   --ca FILE        a private CA certificate to trust; copied to /etc/portalgoo-agent/ca.crt
#   --binary FILE    the agent binary (default: portalgoo-agent or portalgoo-agent-linux-<arch> next to this script)
#   --no-start       install, but don't enable or start the service
#   --uninstall      stop and remove the service, binary and config
#
# Run from the unpacked release archive, which holds the binary, portalgoo-agent.service and config.example.yaml.
# The config (/etc/portalgoo-agent.yaml) is root-only; the service reads it as a systemd credential. Setting
# PORTALGOO_INSTALL_ROOT installs under that folder and skips systemctl (for testing).
set -eu

ROOT="${PORTALGOO_INSTALL_ROOT:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SERVER="" TOKEN="" CA="" BINARY="" START=1 UNINSTALL=0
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
CONF="$ROOT/etc/portalgoo-agent.yaml"
CADIR="$ROOT/etc/portalgoo-agent"
UNIT="$ROOT/etc/systemd/system/portalgoo-agent.service"
systemd() { [ -z "$ROOT" ] && command -v systemctl >/dev/null 2>&1; }

if [ -z "$ROOT" ] && [ "$(id -u)" != 0 ]; then die "run as root (sudo)"; fi

if [ "$UNINSTALL" = 1 ]; then
  if systemd; then systemctl disable --now portalgoo-agent 2>/dev/null || true; fi
  rm -f "$UNIT" "$BIN" "$CONF"
  rm -rf "$CADIR"
  if systemd; then systemctl daemon-reload; fi
  echo "portalgoo-agent removed."
  exit 0
fi

case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  armv7l|armv7*) ARCH=armv7 ;;
  *) die "no build for $(uname -m)" ;;
esac
if [ -z "$BINARY" ]; then
  for f in "$HERE/portalgoo-agent" "$HERE/portalgoo-agent-linux-$ARCH" "$HERE/../bin/portalgoo-agent-linux-$ARCH"; do
    if [ -f "$f" ]; then BINARY="$f"; break; fi
  done
fi
[ -n "$BINARY" ] && [ -f "$BINARY" ] || die "can't find the agent binary; pass --binary"

case "$TOKEN" in ""|hgr_ag_????????????????????????????????*) ;; *) die "the token should start with hgr_ag_ (Settings > Machines)" ;; esac
case "$SERVER" in ""|http://*|https://*) ;; *) die "--server must start with http:// or https://" ;; esac
if [ ! -f "$CONF" ] && { [ -z "$SERVER" ] || [ -z "$TOKEN" ]; }; then die "--server and --token are needed for a new install"; fi

mkdir -p "$(dirname "$BIN")" "$(dirname "$CONF")" "$(dirname "$UNIT")"
install -m 0755 "$BINARY" "$BIN.new" && mv "$BIN.new" "$BIN"

umask 077
if [ ! -f "$CONF" ]; then
  if [ -f "$HERE/config.example.yaml" ]; then cp "$HERE/config.example.yaml" "$CONF"
  else printf 'server: %s\ntoken: %s\n' x x > "$CONF"; fi
fi
set_key() { # key value: replace the key's line, or add it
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
  # 0755 explicitly: umask 077 is in force, and the DynamicUser agent must be able to enter the folder.
  install -d -m 0755 "$CADIR"; install -m 0644 "$CA" "$CADIR/ca.crt"
  set_key caFile /etc/portalgoo-agent/ca.crt
fi
chmod 0600 "$CONF"
umask 022

# The unit asks for the docker, libvirt and systemd-journal groups; keep only the ones this host has, or systemd won't start it.
GRPS=""
for g in docker libvirt systemd-journal; do
  if getent group "$g" >/dev/null 2>&1; then GRPS="$GRPS $g"; fi
done
SRC="$HERE/portalgoo-agent.service"
[ -f "$SRC" ] || SRC="$HERE/../packaging/portalgoo-agent.service"
[ -f "$SRC" ] || die "can't find portalgoo-agent.service next to this script"
if [ -n "$GRPS" ]; then
  sed "s/^SupplementaryGroups=.*/SupplementaryGroups=${GRPS# }/" "$SRC" > "$UNIT"
else
  sed '/^SupplementaryGroups=/d' "$SRC" > "$UNIT"
fi
chmod 0644 "$UNIT"

"$BIN" -version
if systemd && [ "$START" = 1 ]; then
  systemctl daemon-reload
  systemctl enable portalgoo-agent >/dev/null 2>&1
  systemctl restart portalgoo-agent
  echo "portalgoo-agent is running. Logs: journalctl -u portalgoo-agent"
else
  echo "portalgoo-agent installed (not started)."
fi
