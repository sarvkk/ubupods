#!/bin/bash
# Build only the daemon (no indicator/extension). Useful for CI / headless.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DAEMON="$ROOT/daemon"
BUILD="$DAEMON/build"
PREFIX="${HOME}/.local"

if [[ $EUID == 0 ]]; then
  echo "Run this installer as your desktop user, without sudo." >&2
  exit 1
fi
if [[ ! -f "$DAEMON/CMakeLists.txt" ]]; then
  echo "Missing daemon/CMakeLists.txt. Restore the bundled daemon from this checkout before installing." >&2
  exit 1
fi

# apt deps check (non-fatal if already installed)
for p in build-essential cmake ninja-build pkg-config libssl-dev libpulse-dev qt6-base-dev qt6-connectivity-dev qt6-declarative-dev qt6-tools-dev; do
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
