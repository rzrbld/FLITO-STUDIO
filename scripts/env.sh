#!/usr/bin/env bash
# Build environment for the Tauri shell on Linux without system WebKitGTK dev packages.
# Uses the local sysroot assembled by scripts/setup-runtime.sh (or scripts/sysroot-linux.sh).
set -euo pipefail

SYSROOT="${IMG23D_SYSROOT:-$HOME/.local/img23d/sysroot}"
if [ -d "$SYSROOT" ]; then
  PCPATH="$(find "$SYSROOT" -name '*.pc' -printf '%h\n' 2>/dev/null | sort -u | paste -sd: -)"
  export PKG_CONFIG_PATH="${PCPATH}${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
fi

export PIXI_NO_TELEMETRY=1
