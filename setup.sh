#!/bin/bash
# Ubupods setup for Ubuntu 24.04 — apt + cmake/ninja in ~/.local
# Mirrors omarchy-pods/setup but for Ubuntu (no `omarchy pkg`, no pacman).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DAEMON="$ROOT/daemon"
BUILD="$DAEMON/build"
PREFIX="${HOME}/.local"
BIN="$PREFIX/bin"

if [[ $EUID == 0 ]]; then
  echo "Run this installer as your desktop user, without sudo." >&2
  exit 1
fi
if [[ ! -f "$DAEMON/CMakeLists.txt" ]]; then
  echo "Missing daemon/CMakeLists.txt. Restore the bundled daemon from this checkout before installing." >&2
  exit 1
fi

# --- 1) apt deps (Ubuntu 24.04 Noble, GNOME 46, Qt 6.4) ---
# Arch names from upstream setup: cmake ninja qt6-connectivity qt6-tools qt6-declarative pkgconf libpulse
# Ubuntu equivalents (with extra deps daemon/CMakeLists.txt actually needs):
APT_PKGS=(
  build-essential
  cmake
  ninja-build
  pkg-config
  libssl-dev
  libpulse-dev
  qt6-base-dev
  qt6-connectivity-dev
  qt6-declarative-dev
  qt6-tools-dev
  # indicator runtime
  gir1.2-ayatanaappindicator3-0.1
  python3-gi
  python3-gi-cairo
  python3-dbus
)

echo "[ubupods] Installing apt dependencies (Ubuntu 24.04)..."
if ! command -v apt >/dev/null 2>&1; then
  echo "apt not found — are you on Ubuntu/Debian?" >&2
  exit 1
fi

# Only sudo when needed; install missing pkgs
MISSING=()
for p in "${APT_PKGS[@]}"; do
  if ! dpkg -s "$p" >/dev/null 2>&1; then
    MISSING+=("$p")
  fi
done
if [ ${#MISSING[@]} -gt 0 ]; then
  echo "  missing: ${MISSING[*]}"
  sudo apt update
  sudo apt install -y "${MISSING[@]}"
else
  echo "  all apt deps already installed."
fi

# Optional: bluetooth stack
if ! dpkg -s bluez >/dev/null 2>&1; then
  echo "[ubupods] bluez not installed — installing..."
  sudo apt install -y bluez
fi

# --- 3) build daemon into ~/.local (unit expects %h/.local/bin/librepods) ---
echo "[ubupods] Building librepods daemon..."
cmake -S "$DAEMON" -B "$BUILD" -G Ninja -DBUILD_TESTING=OFF
cmake --build "$BUILD"
cmake --install "$BUILD" --prefix "$PREFIX"

# Ensure ~/.local/bin on PATH for this shell (Ubuntu already adds it via ~/.profile)
export PATH="$BIN:$PATH"
if ! command -v librepods-ctl >/dev/null 2>&1; then
  echo "[ubupods] WARNING: librepods-ctl not on PATH after install. Add to ~/.profile:"
  echo '  export PATH="$HOME/.local/bin:$PATH"'
fi

# --- 4) systemd user unit ---
# With --prefix ~/.local, cmake installs librepods.service to ~/.local/share/systemd/user/
echo "[ubupods] Enabling librepods.service (user, graphical-session.target)..."
systemctl --user daemon-reload
systemctl --user enable librepods.service
# restart (not enable --now) so an already-running old binary is replaced after update
if systemctl --user is-active --quiet librepods.service; then
  systemctl --user restart librepods.service
else
  systemctl --user start librepods.service
fi
systemctl --user is-active --quiet librepods.service && echo "  librepods is running." || echo "  librepods failed — check: journalctl --user -u librepods.service"

"$ROOT/scripts/install-indicator.sh"

# --- 6) optional GNOME extension ---
if [ -d "$ROOT/gnome-extension" ] && [ -f "$ROOT/gnome-extension/extension.js" ]; then
  echo ""
  read -r -p "[ubupods] Install GNOME Shell extension to top bar as well? [y/N] " ans || true
  if [[ "$ans" =~ ^[Yy] ]]; then
    "$ROOT/scripts/install-extension.sh"
  else
    echo "  skip extension — you can install later: ./scripts/install-extension.sh"
  fi
fi

echo ""
echo "[ubupods] Done."
echo "  Pair AirPods in Settings → Bluetooth. Icon appears when connected."
echo "  Status: cat ~/.local/state/librepods/status.json | python3 -m json.tool"
echo "  Control: librepods-ctl status"
echo "  Logs: journalctl --user -u librepods.service -f"
echo "  Keep tray visible: indicator hides when disconnected by default (like hideWhenDisconnected)."
