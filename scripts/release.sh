#!/bin/bash
# Builds the Portalgoo image and tags it with the version and commit (SPEC.md, Deployment > Image).
#
#   scripts/release.sh                      build, tag portalgoo:<version>, portalgoo:<version>-<sha>, portalgoo:latest
#   REGISTRY=registry.example.home/owner scripts/release.sh
#                                           also tag <registry>/portalgoo:<version>, :<version>-<sha> and :latest
#   REGISTRY=... scripts/release.sh --push  and push those registry tags (log in first: docker login <host>)
#
# The version comes from apps/web/package.json; the sha is the short commit. A tree with uncommitted changes gets a
# "-dirty" sha and is never pushed, so a pushed tag always names a commit you can check out.
# PLATFORM=linux/amd64 builds for another architecture (docker buildx; the default is the machine's own).
set -euo pipefail
cd "$(dirname "$0")/.."

PUSH=0
for arg in "$@"; do
  case "$arg" in
    --push) PUSH=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

VERSION=$(node -p "require('./apps/web/package.json').version")
SHA=$(git rev-parse --short=7 HEAD)
if [ -n "$(git status --porcelain)" ]; then SHA="$SHA-dirty"; fi
LOCAL_TAGS=("portalgoo:$VERSION" "portalgoo:$VERSION-$SHA" "portalgoo:latest")

# A push needs a registry and a committed tree: check before spending minutes on a build that couldn't be pushed.
if [ "$PUSH" = 1 ]; then
  [ -n "${REGISTRY:-}" ] || { echo "--push needs REGISTRY=<host>/<owner>" >&2; exit 2; }
  case "$SHA" in *-dirty) echo "Refusing to push a build of uncommitted changes. Commit first." >&2; exit 1 ;; esac
fi

echo "Building Portalgoo $VERSION ($SHA)"
BUILD=(docker build -f docker/Dockerfile --build-arg "VERSION=$VERSION" --build-arg "GIT_SHA=$SHA")
[ -n "${PLATFORM:-}" ] && BUILD=(docker buildx build --load --platform "$PLATFORM" -f docker/Dockerfile --build-arg "VERSION=$VERSION" --build-arg "GIT_SHA=$SHA")
for t in "${LOCAL_TAGS[@]}"; do BUILD+=(-t "$t"); done
"${BUILD[@]}" .

REMOTE_TAGS=()
if [ -n "${REGISTRY:-}" ]; then
  REGISTRY=${REGISTRY%/}
  for t in "$VERSION" "$VERSION-$SHA" latest; do
    docker tag "portalgoo:$VERSION-$SHA" "$REGISTRY/portalgoo:$t"
    REMOTE_TAGS+=("$REGISTRY/portalgoo:$t")
  done
fi

echo
echo "Tagged:"
printf '  %s\n' "${LOCAL_TAGS[@]}" ${REMOTE_TAGS[@]+"${REMOTE_TAGS[@]}"}

if [ "$PUSH" = 1 ]; then
  for t in ${REMOTE_TAGS[@]+"${REMOTE_TAGS[@]}"}; do docker push "$t"; done
  echo "Pushed ${#REMOTE_TAGS[@]} tags to $REGISTRY"
elif [ -n "${REGISTRY:-}" ]; then
  echo
  echo "Not pushed. To push: REGISTRY=$REGISTRY $0 --push"
fi
