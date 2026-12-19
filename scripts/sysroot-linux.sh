#!/usr/bin/env bash
#
# Builds a local WebKitGTK/GTK development sysroot so the Tauri shell can compile on Linux
# without root and without system -dev packages. Runtime libraries must already be installed
# (any desktop Ubuntu/Debian has them).
#
#   bash scripts/sysroot-linux.sh
#
# Then build with:  bash scripts/dev.sh        (or:  source scripts/env.sh && cargo tauri dev)
#
set -euo pipefail

SYSROOT="${IMG23D_SYSROOT:-$HOME/.local/img23d/sysroot}"

if pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  echo "system WebKitGTK dev files already present; nothing to do."
  exit 0
fi

command -v apt-get >/dev/null 2>&1 || { echo "apt-get is required (Debian/Ubuntu)" >&2; exit 1; }
command -v dpkg >/dev/null 2>&1 || { echo "dpkg is required" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"

echo "== resolving the -dev package closure =="
apt-cache depends --recurse --no-recommends --no-suggests --no-conflicts --no-breaks --no-replaces --no-enhances \
  libwebkit2gtk-4.1-dev libssl-dev librsvg2-dev 2>/dev/null | grep -E '^[a-z0-9]' | sort -u > closure.txt

: > missing.txt
while read -r pkg; do
  dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed" || echo "$pkg" >> missing.txt
done < closure.txt

grep -E -- '-dev(:amd64)?$' missing.txt | sed 's/:amd64$//' | sort -u > dev.txt || true
echo krb5-multidev >> dev.txt  # provides the real mit-krb5 pkg-config files behind libkrb5-dev's symlinks

echo "== downloading $(wc -l < dev.txt) packages =="
xargs -a dev.txt -n 25 apt-get download >>download.log 2>&1 || true
count="$(find . -maxdepth 1 -name '*.deb' | wc -l)"
[ "$count" -gt 0 ] || { echo "no packages downloaded (see download.log)" >&2; exit 1; }

echo "== extracting into $SYSROOT =="
rm -rf "$SYSROOT"
mkdir -p "$SYSROOT"
find . -maxdepth 1 -name '*.deb' -exec dpkg -x {} "$SYSROOT" \;

# Point .pc files at the sysroot instead of /usr.
grep -rl '^prefix=/usr$' "$SYSROOT" --include='*.pc' 2>/dev/null |
  xargs -r sed -i "s|^prefix=/usr$|prefix=$SYSROOT/usr|"

# Dev packages ship .so symlinks whose targets are the system's runtime libs; link them absolutely.
cd "$SYSROOT"
find . -xtype l -name '*.so*' | while read -r link; do
  target="$(readlink "$link")"
  case "$target" in
    */*) real="$(find /usr/lib/x86_64-linux-gnu /lib/x86_64-linux-gnu -maxdepth 2 -name "$(basename "$target")" 2>/dev/null | head -1)" ;;
    *) real="$(find /usr/lib/x86_64-linux-gnu -maxdepth 1 -name "$target" 2>/dev/null | head -1)" ;;
  esac
  if [ -n "$real" ]; then
    ln -sf "$real" "$link" || true
  fi
done

PCPATH="$(find "$SYSROOT" -name '*.pc' -printf '%h\n' | sort -u | paste -sd:)"
export PKG_CONFIG_PATH="$PCPATH"

echo "== verifying pkg-config =="
for pkg in webkit2gtk-4.1 javascriptcoregtk-4.1 gtk+-3.0 libsoup-3.0 librsvg-2.0; do
  if pkg-config --exists "$pkg"; then
    echo "  ok  $pkg $(pkg-config --modversion "$pkg")"
  else
    echo "  missing $pkg" >&2
    exit 1
  fi
done

echo
echo "sysroot ready: $SYSROOT"
echo "The dev scripts source scripts/env.sh, which adds this sysroot to PKG_CONFIG_PATH."
