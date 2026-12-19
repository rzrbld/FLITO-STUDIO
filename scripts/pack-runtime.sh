#!/usr/bin/env bash
#
# Packs a working img23d runtime into a relocatable archive for the first-run installer
# (`scripts/setup-runtime.sh --from-archive`, or the app's "Install engine" button when
# IMG23D_RUNTIME_ARCHIVE / ~/.img23d/runtime-archive points at the file).
#
#   bash scripts/pack-runtime.sh [output.tar.gz]
#
# The archive contains env/ (the Python environment) and flito/ (the patched ml-flito
# checkout). It does not contain model weights; the app downloads those on first use.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_PREFIX="${IMG23D_RUNTIME_ENV:-$HOME/.img23d/runtime/.pixi/envs/default}"
FLITO_DIR="${FLITO_DIR:-$HOME/.img23d/ml-flito}"
OUT="${1:-img23d-runtime-$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m).tar.gz}"

[ -x "$ENV_PREFIX/bin/python" ] || { echo "runtime env not found at $ENV_PREFIX" >&2; exit 1; }
[ -d "$FLITO_DIR" ] || { echo "FLiTo checkout not found at $FLITO_DIR" >&2; exit 1; }

# The runtime must not depend on the source checkout: editable installs would leave
# absolute .pth paths behind. Reinstall the FLiTo packages as regular copies.
SITE="$ENV_PREFIX/lib/python3.11/site-packages"
if ls "$SITE"/__editable__* >/dev/null 2>&1; then
  echo "== converting editable installs to regular packages =="
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$ENV_PREFIX/bin/python" --no-deps --force-reinstall "$FLITO_DIR" "$FLITO_DIR/libraries/plibs"
  else
    "$ENV_PREFIX/bin/python" -m pip install --no-deps --force-reinstall "$FLITO_DIR" "$FLITO_DIR/libraries/plibs"
  fi
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== staging env =="
mkdir -p "$WORK/env"
tar -C "$ENV_PREFIX" -cf - . | tar -C "$WORK/env" -xf -

echo "== staging the FLiTo checkout =="
mkdir -p "$WORK/flito"
tar -C "$FLITO_DIR" --exclude=.git --exclude=results --exclude=artifacts -cf - . | tar -C "$WORK/flito" -xf -

cat > "$WORK/img23d-runtime.json" <<EOF
{
  "platform": "$(uname -s)-$(uname -m)",
  "created": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "python": "env/bin/python",
  "flito": "flito"
}
EOF

echo "== writing $OUT =="
tar -C "$WORK" -I pigz -cf "$OUT" env flito img23d-runtime.json 2>/dev/null || \
  tar -C "$WORK" -czf "$OUT" env flito img23d-runtime.json
echo "done: $OUT ($(du -h "$OUT" | cut -f1))"
echo "Install with: bash scripts/setup-runtime.sh --from-archive $OUT"
