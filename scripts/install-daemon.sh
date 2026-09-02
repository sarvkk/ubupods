#!/bin/bash
# Build only the daemon (no indicator/extension). Useful for CI / headless.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DAEMON="$ROOT/daemon"
BUILD="$DAEMON/build"
PREFIX="${HOME}/.local"

if [ ! -f "$DAEMON/CMakeLists.txt" ]; then
  echo "daemon/CMakeLists.txt missing — fetching from upstream..." >&2
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  git clone --depth 1 https://github.com/thisisgm/omarchy-pods.git "$TMP/omarchy-pods"
  rm -rf "$DAEMON"
  cp -a "$TMP/omarchy-pods/daemon" "$ROOT/daemon"
  rm -rf "$TMP"
  trap - EXIT
fi

# apt deps check (non-fatal if already installed)
for p in cmake ninja-build pkg-config libssl-dev libpulse-dev qt6-base-dev qt6-connectivity-dev qt6-declarative-dev qt6-tools-dev; do
  if ! dpkg -s "$p" >/dev/null 2>&1; then
    echo "missing $p — run: sudo apt install $p" >&2
  fi
done

cmake -S "$DAEMON" -B "$BUILD" -G Ninja -DBUILD_TESTING=OFF
cmake --build "$BUILD"
cmake --install "$BUILD" --prefix "$PREFIX"
systemctl --user daemon-reload
systemctl --user enable librepods.service
systemctl --user restart librepods.service
systemctl --user is-active --quiet librepods.service && echo "librepods running" || { echo "failed"; journalctl --user -u librepods.service --no-pager -n 50; exit 1; }
