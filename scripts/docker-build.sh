#!/usr/bin/env bash
#
# Builds the img23d web container image.
#
#   bash scripts/docker-build.sh            # lightweight image, host runtime mounted at run time
#   bash scripts/docker-build.sh --full     # self-contained image (~18 GB, needs a runtime archive)
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="mounted"
TAG="img23d:local"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --full) MODE="full"; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) TAG="$1"; shift ;;
  esac
done

command -v docker >/dev/null 2>&1 || { echo "docker is required" >&2; exit 1; }

echo "== building the web UI =="
(cd "$ROOT" && npm run build:vite)

if [ "$MODE" = "full" ]; then
  ARCHIVE="${IMG23D_RUNTIME_ARCHIVE:-$HOME/.img23d/img23d-runtime-linux-x86_64.tar.gz}"
  CONTEXT="${IMG23D_DOCKER_CONTEXT:-$HOME/.img23d/docker-context}"
  [ -f "$ARCHIVE" ] || {
    echo "runtime archive not found: $ARCHIVE" >&2
    echo "build one with: bash scripts/pack-runtime.sh" >&2
    exit 1
  }
  echo "== staging the self-contained build context =="
  rm -rf "$CONTEXT"
  mkdir -p "$CONTEXT/runtime"
  tar -xzf "$ARCHIVE" -C "$CONTEXT/runtime"
  cp -a "$ROOT/backend" "$CONTEXT/backend"
  cp -a "$ROOT/dist" "$CONTEXT/dist"
  cp "$ROOT/docker/Dockerfile" "$CONTEXT/Dockerfile"
  find "$CONTEXT/backend" -type d -name "__pycache__" -prune -exec rm -rf {} + 2>/dev/null || true
  echo "== docker build (runtime layer ~11 GB) =="
  docker build -t "$TAG" "$CONTEXT"
else
  CONTEXT="${IMG23D_DOCKER_CONTEXT:-$HOME/.img23d/docker-context-mounted}"
  echo "== staging the lightweight build context =="
  rm -rf "$CONTEXT"
  mkdir -p "$CONTEXT"
  cp -a "$ROOT/backend" "$CONTEXT/backend"
  cp -a "$ROOT/dist" "$CONTEXT/dist"
  cp "$ROOT/docker/Dockerfile.mounted" "$CONTEXT/Dockerfile"
  find "$CONTEXT/backend" -type d -name "__pycache__" -prune -exec rm -rf {} + 2>/dev/null || true
  echo "== docker build =="
  docker build -t "$TAG" "$CONTEXT"
fi

echo
echo "done: $TAG"
echo "run: bash scripts/docker-run.sh   (or: docker compose up -d)"
