#!/bin/bash
# Builds portalgoo-agent for every target into bin/ (SPEC.md "Builds"). Run on a Mac: the darwin builds use cgo
# (CPU, disk I/O and temperature via gopsutil, and the sleep notice via IOKit); Linux builds are static.
#   ./build.sh            all targets
#   VERSION=0.5.0 ./build.sh   (default: the VERSION file)
#   TARGETS=linux ./build.sh    only the Linux builds (static, any machine); TARGETS=darwin only the Mac ones;
#   TARGETS=windows             only the Windows builds (static, any machine)
# Needs current Go and Go 1.20.14 (go install golang.org/dl/go1.20.14@latest && go1.20.14 download).
set -euo pipefail
cd "$(dirname "$0")"
VERSION="${VERSION:-$(tr -d '[:space:]' < VERSION)}"
GO="${GO:-go}"
GO120="${GO120:-$(command -v go1.20.14 || echo "$HOME/go/bin/go1.20.14")}"
LDFLAGS="-s -w -X main.version=$VERSION"
export GOTOOLCHAIN=local
mkdir -p bin

build() { # out goos goarch cgo [env...]
  local out=$1 os=$2 arch=$3 cgo=$4; shift 4
  echo "== $out"
  env GOOS="$os" GOARCH="$arch" CGO_ENABLED="$cgo" "$@" -trimpath -ldflags "$LDFLAGS" -o "bin/$out" . 2>&1 \
    | grep -v -e 'warning: variable length array' -e '^# github.com/shoenig/go-m1cpu' -e 'cpu.go:7[57]' || true
  test -f "bin/$out"
}

TARGETS="${TARGETS:-all}"
if [ "$TARGETS" = all ] || [ "$TARGETS" = linux ]; then
build portalgoo-agent-linux-amd64  linux amd64 0 "$GO" build
build portalgoo-agent-linux-arm64  linux arm64 0 "$GO" build
GOARM=7 build portalgoo-agent-linux-armv7 linux arm 0 "$GO" build
fi
if [ "$TARGETS" = all ] || [ "$TARGETS" = windows ]; then
build portalgoo-agent-windows-amd64.exe windows amd64 0 "$GO" build
build portalgoo-agent-windows-arm64.exe windows arm64 0 "$GO" build
fi
if [ "$TARGETS" = all ] || [ "$TARGETS" = darwin ]; then
build portalgoo-agent-darwin-arm64 darwin arm64 1 CC="clang -arch arm64" CGO_CFLAGS="-mmacosx-version-min=13.0" CGO_LDFLAGS="-mmacosx-version-min=13.0" "$GO" build
build portalgoo-agent-darwin-amd64 darwin amd64 1 CC="clang -arch x86_64" CGO_CFLAGS="-mmacosx-version-min=13.0" CGO_LDFLAGS="-mmacosx-version-min=13.0" "$GO" build
# macOS 10.13 to 10.15 (High Sierra): Go 1.20 is the last release that runs there.
build portalgoo-agent-darwin-amd64-legacy darwin amd64 1 CC="clang -arch x86_64" CGO_CFLAGS="-mmacosx-version-min=10.13" CGO_LDFLAGS="-mmacosx-version-min=10.13" "$GO120" build
fi
ls -l bin/
