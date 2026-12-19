#!/usr/bin/env bash
#
# Starts the img23d web service with docker compose (detached, restarts on failure).
# Reads pythonPath / flitoDir / dataDir from ~/.img23d/config.json when present.
#
#   bash scripts/docker-up.sh       # then open http://<lan-ip>:7317
#   bash scripts/docker-up.sh stop  # stop the service
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$HOME/.img23d/config.json"

IMG23D_RUNTIME="${IMG23D_RUNTIME:-}"
IMG23D_FLITO="${IMG23D_FLITO:-}"
IMG23D_DATA="${IMG23D_DATA:-}"

if [ -f "$CONFIG" ] && command -v python3 >/dev/null 2>&1; then
  PARSED="$(python3 -c 'import json,sys; c=json.load(open(sys.argv[1])); p=c.get("pythonPath") or ""; print(p, c.get("flitoDir") or "", c.get("dataDir") or "")' "$CONFIG")"
  read -r CFG_PYTHON CFG_FLITO CFG_DATA <<<"$PARSED"
  if [ -z "$IMG23D_RUNTIME" ] && [ -n "$CFG_PYTHON" ]; then
    IMG23D_RUNTIME="$(cd "$(dirname "$CFG_PYTHON")/.." && pwd)"
  fi
  IMG23D_FLITO="${IMG23D_FLITO:-$CFG_FLITO}"
  IMG23D_DATA="${IMG23D_DATA:-$CFG_DATA}"
fi

IMG23D_RUNTIME="${IMG23D_RUNTIME:-$HOME/.img23d/runtime/.pixi/envs/default}"
IMG23D_FLITO="${IMG23D_FLITO:-$HOME/.img23d/ml-flito}"
IMG23D_DATA="${IMG23D_DATA:-$HOME/.img23d/data}"

export IMG23D_RUNTIME IMG23D_FLITO IMG23D_DATA

if [ "${1:-}" = "stop" ]; then
  exec docker compose -f "$ROOT/docker-compose.yml" down
fi

docker compose -f "$ROOT/docker-compose.yml" up -d "$@"
docker ps --filter name=img23d --format "{{.Names}} {{.Status}} {{.Ports}}"

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo "img23d web: http://127.0.0.1:7317"
if [ -n "$IP" ]; then echo "LAN:        http://${IP}:7317"; fi
