#!/bin/bash
# Packs the builds from ./build.sh into install archives in bin/release/ (SPEC.md "Install"):
#   portalgoo-agent-<version>-linux-<arch>.tar.gz   binary as portalgoo-agent, install.sh, portalgoo-agent.service, example config
#   portalgoo-agent-<version>-macos.tar.gz          all three darwin binaries, install.sh (picks one), plist, example config
#   portalgoo-agent-<version>-windows-<arch>.zip    portalgoo-agent.exe, install.ps1, example config
# Each unpacks to portalgoo-agent/; then: sudo ./portalgoo-agent/install.sh --server <url> --token <token>
#   TARGETS=linux ./package.sh   only the Linux archives; TARGETS=darwin only the macOS one; TARGETS=windows the zips
# SHA256SUMS is written only for a full run; the release workflow sums the files from both runners itself.
set -euo pipefail
cd "$(dirname "$0")"
VERSION="${VERSION:-$(tr -d '[:space:]' < VERSION)}"
OUT=bin/release
TARGETS="${TARGETS:-all}"
rm -rf "$OUT" && mkdir -p "$OUT"
stage() { local d; d="$(mktemp -d)"; mkdir "$d/portalgoo-agent"; echo "$d"; }

if [ "$TARGETS" = all ] || [ "$TARGETS" = linux ]; then
for arch in amd64 arm64 armv7; do
  d="$(stage)"
  cp "bin/portalgoo-agent-linux-$arch" "$d/portalgoo-agent/portalgoo-agent"
  cp install/install-linux.sh "$d/portalgoo-agent/install.sh"
  cp packaging/portalgoo-agent.service packaging/config.example.yaml ../LICENSE "$d/portalgoo-agent/"
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$d" -czf "$OUT/portalgoo-agent-$VERSION-linux-$arch.tar.gz" portalgoo-agent
  rm -rf "$d"
done
fi

if [ "$TARGETS" = all ] || [ "$TARGETS" = darwin ]; then
d="$(stage)"
cp bin/portalgoo-agent-darwin-arm64 bin/portalgoo-agent-darwin-amd64 bin/portalgoo-agent-darwin-amd64-legacy "$d/portalgoo-agent/"
cp install/install-macos.sh "$d/portalgoo-agent/install.sh"
cp packaging/dev.portalgoo.agent.plist packaging/config.example.yaml ../LICENSE "$d/portalgoo-agent/"
COPYFILE_DISABLE=1 tar --no-xattrs -C "$d" -czf "$OUT/portalgoo-agent-$VERSION-macos.tar.gz" portalgoo-agent
rm -rf "$d"
fi
if [ "$TARGETS" = all ] || [ "$TARGETS" = windows ]; then
for arch in amd64 arm64; do
  d="$(stage)"
  cp "bin/portalgoo-agent-windows-$arch.exe" "$d/portalgoo-agent/portalgoo-agent.exe"
  cp install/install-windows.ps1 "$d/portalgoo-agent/install.ps1"
  cp packaging/config.example.yaml ../LICENSE "$d/portalgoo-agent/"
  (cd "$d" && zip -qrX "$OLDPWD/$OUT/portalgoo-agent-$VERSION-windows-$arch.zip" portalgoo-agent)
  rm -rf "$d"
done
fi
if [ "$TARGETS" = all ]; then (cd "$OUT" && shasum -a 256 ./*.tar.gz ./*.zip > SHA256SUMS); fi
ls -l "$OUT"
