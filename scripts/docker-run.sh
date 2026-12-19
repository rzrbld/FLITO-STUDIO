#!/usr/bin/env bash
#
# Runs the img23d web container with LAN access, mounting the host runtime:
#
#   bash scripts/docker-run.sh                 # http://<lan-ip>:7317
#
# Reads pythonPath / flitoDir / dataDir from ~/.img23d/config.json when present.
# Overrides: IMG23D_IMAGE, IMG23D_PORT, IMG23D_PYTHON, IMG23D_FLITO_DIR, IMG23D_DATA.
#
set -euo pipefail

IMAGE="${IMG23D_IMAGE:-img23d:local}"
PORT="${IMG23D_PORT:-7317}"
CONFIG="$HOME/.img23d/config.json"

PYTHON="${IMG23D_PYTHON:-}"
FLITO="${IMG23D_FLITO_DIR:-}"
DATA="${IMG23D_DATA:-}"

if [ -f "$CONFIG" ] && command -v python3 >/dev/null 2>&1; then
  PARSED="$(python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); print(c.get("pythonPath") or "", c.get("flitoDir") or "", c.get("dataDir") or "")' "$CONFIG")"
  read -r CFG_PYTHON CFG_FLITO CFG_DATA <<<"$PARSED"
  PYTHON="${PYTHON:-$CFG_PYTHON}"
  FLITO="${FLITO:-$CFG_FLITO}"
  DATA="${DATA:-$CFG_DATA}"
fi

PYTHON="${PYTHON:-$HOME/.img23d/runtime/.pixi/envs/default/bin/python}"
FLITO="${FLITO:-$HOME/.img23d/ml-flito}"
DATA="${DATA:-$HOME/.img23d/data}"

command -v docker >/dev/null 2>&1 || { echo "docker is required" >&2; exit 1; }
[ -x "$PYTHON" ] || { echo "runtime python not found: $PYTHON (run scripts/setup-runtime.sh)" >&2; exit 1; }
[ -d "$FLITO" ] || { echo "FLiTo checkout not found: $FLITO" >&2; exit 1; }
mkdir -p "$DATA"

RUNTIME_DIR="$(cd "$(dirname "$PYTHON")/.." && pwd)"

VOLUMES=(
  -v "$RUNTIME_DIR:/runtime:ro"
  -v "$FLITO:/flito"
  -v "$DATA:/data"
)
if [ -d "$HOME/.cache/torch" ]; then VOLUMES+=(-v "$HOME/.cache/torch:/root/.cache/torch"); fi
if [ -d "$HOME/.cache/nvdiffrast" ]; then VOLUMES+=(-v "$HOME/.cache/nvdiffrast:/root/.cache/nvdiffrast"); fi
if [ -d "$HOME/.u2net" ]; then VOLUMES+=(-v "$HOME/.u2net:/root/.u2net:ro"); fi

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo "runtime: $RUNTIME_DIR"
echo "flito:   $FLITO"
echo "data:    $DATA"
echo "img23d web: http://127.0.0.1:${PORT}"
if [ -n "$LAN_IP" ]; then echo "LAN:        http://${LAN_IP}:${PORT}"; fi

exec docker run --rm --name img23d \
  --gpus all \
  -p "${PORT}:7317" \
  "${VOLUMES[@]}" \
  "$IMAGE"
