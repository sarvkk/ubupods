#!/bin/bash
# Ubupods setup for Ubuntu 24.04 — apt + cmake/ninja in ~/.local
# Mirrors omarchy-pods/setup but for Ubuntu (no `omarchy pkg`, no pacman).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DAEMON="$ROOT/daemon"
BUILD="$DAEMON/build"
PREFIX="${HOME}/.local"
BIN="$PREFIX/bin"

# --- 1) apt deps (Ubuntu 24.04 Noble, GNOME 46, Qt 6.4) ---
# Arch names from upstream setup: cmake ninja qt6-connectivity qt6-tools qt6-declarative pkgconf libpulse
# Ubuntu equivalents (with extra deps daemon/CMakeLists.txt actually needs):
APT_PKGS=(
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

# --- 2) ensure daemon sources exist ---
# This repo may be cloned without --recursive; daemon/ is the patched librepods linux/ subtree.
if [ ! -f "$DAEMON/CMakeLists.txt" ]; then
  echo "[ubupods] daemon/ not found — fetching from thisisgm/omarchy-pods..."
  if [ -d "$DAEMON" ]; then
    rm -rf "$DAEMON"
  fi
  # shallow clone just to copy daemon/ (avoid pulling whole history into this repo)
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  git clone --depth 1 https://github.com/thisisgm/omarchy-pods.git "$TMP/omarchy-pods"
  cp -a "$TMP/omarchy-pods/daemon" "$ROOT/daemon"
  # keep UPSTREAM + LICENSE alongside
  mkdir -p "$ROOT/daemon"
  echo "[ubupods] daemon fetched at $(grep -m1 forked daemon/UPSTREAM.md 2>/dev/null || echo unknown)."
  rm -rf "$TMP"
  trap - EXIT
else
  echo "[ubupods] daemon sources present."
fi

# --- 2b) patch daemon for Ubuntu 24.04 Qt 6.4 ---
# Upstream uses Qt 6.5 APIs (GenericStateLocation, setColorScheme) that fail on Noble's Qt 6.4.
if grep -q "GenericStateLocation" "$DAEMON/main.cpp" 2>/dev/null; then
  echo "[ubupods] Patching daemon for Qt 6.4 (Ubuntu 24.04)..."
  # keep a backup once
  cp -n "$DAEMON/main.cpp" "$DAEMON/main.cpp.bak" 2>/dev/null || true
  python3 <<'PYPATCH'
import pathlib, re
p = pathlib.Path("daemon/main.cpp")
t = p.read_text()
if "ubupodsStateDir" not in t:
    t = t.replace(
        '#include "systemsleepmonitor.hpp"\n#include "controlreconnect.hpp"',
        '#include "systemsleepmonitor.hpp"\n#include "controlreconnect.hpp"\n\n// Ubuntu 24.04 ships Qt 6.4 — GenericStateLocation and setColorScheme are 6.5+.\n#if QT_VERSION < QT_VERSION_CHECK(6, 5, 0)\ninline QString ubupodsStateDir() {\n    QString base = qEnvironmentVariable("XDG_STATE_HOME");\n    if (base.isEmpty()) base = QDir::homePath() + QStringLiteral("/.local/state");\n    return base + QStringLiteral("/librepods");\n}\n#else\ninline QString ubupodsStateDir() {\n    return QStandardPaths::writableLocation(QStandardPaths::GenericStateLocation) + QStringLiteral("/librepods");\n}\n#endif'
    )
    t = t.replace(
        '        const QString dir = QStandardPaths::writableLocation(QStandardPaths::GenericStateLocation)\n            + QStringLiteral("/librepods");',
        '        const QString dir = ubupodsStateDir();'
    )
    t = t.replace(
        '        QFile::remove(QStandardPaths::writableLocation(QStandardPaths::GenericStateLocation)\n                      + QStringLiteral("/librepods/status.json"));',
        '        QFile::remove(ubupodsStateDir() + QStringLiteral("/status.json"));'
    )
    t = t.replace(
        '        QQuickStyle::setStyle("Basic");\n        appOwner = std::make_unique<QApplication>(argc, argv);\n        QGuiApplication::styleHints()->setColorScheme(Qt::ColorScheme::Dark);',
        '        QQuickStyle::setStyle("Basic");\n        appOwner = std::make_unique<QApplication>(argc, argv);\n#if QT_VERSION >= QT_VERSION_CHECK(6, 5, 0)\n        QGuiApplication::styleHints()->setColorScheme(Qt::ColorScheme::Dark);\n#endif'
    )
    p.write_text(t)
    print("  patched main.cpp for Qt 6.4")
else:
    print("  already patched")
PYPATCH
fi

# --- 3) build daemon into ~/.local (unit expects %h/.local/bin/librepods) ---
echo "[ubupods] Building librepods daemon..."
cmake -S "$DAEMON" -B "$BUILD" -G Ninja -DBUILD_TESTING=OFF
cmake --build "$BUILD"
cmake --install "$BUILD" --prefix "$PREFIX"

# Ubuntu user manager cannot handle the upstream hardening (ProtectSystem=strict etc fails with 218/CAPABILITIES)
# Replace the installed unit with a minimal one that works on Noble's systemd 255.
INSTALLED_UNIT="$PREFIX/share/systemd/user/librepods.service"
if grep -q "ProtectSystem=strict" "$INSTALLED_UNIT" 2>/dev/null; then
  echo "[ubupods] Patching systemd unit for Ubuntu 24.04..."
  cat > "$INSTALLED_UNIT" <<'UNIT'
[Unit]
Description=librepods AirPods daemon (Ubuntu 24.04)
After=graphical-session.target
PartOf=graphical-session.target

[Service]
Type=simple
Environment=QT_LOGGING_RULES=openpods.debug=false
ExecStart=%h/.local/bin/librepods --headless
Restart=on-failure
RestartSec=5

[Install]
WantedBy=graphical-session.target
UNIT
fi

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

# --- 5) indicator ---
echo "[ubupods] Installing indicator to ~/.local/bin/ubupods-indicator..."
mkdir -p "$BIN"
install -m 755 "$ROOT/indicator/ubupods-indicator.py" "$BIN/ubupods-indicator"
install -m 644 "$ROOT/indicator/model.py" "$BIN/model.py"
# also keep a copy for direct repo run
cp -f "$ROOT/indicator/model.py" "$BIN/model.py"

# autostart
mkdir -p "${HOME}/.config/autostart"
cat > "${HOME}/.config/autostart/ubupods-indicator.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=Ubupods Indicator
Comment=AirPods battery + listening modes for Ubuntu (watches librepods status.json)
Exec=ubupods-indicator
Icon=audio-headphones
Terminal=false
Categories=Utility;
X-GNOME-Autostart-enabled=true
DESKTOP
echo "  autostart: ~/.config/autostart/ubupods-indicator.desktop"

# try to start it now (non-fatal if no tray host)
if command -v ubupods-indicator >/dev/null 2>&1; then
  if [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
    echo "  no DISPLAY/WAYLAND_DISPLAY — indicator not started (will autostart on next login)."
  else
    # kill old instance if running
    pkill -f ubupods-indicator.py 2>/dev/null || true
    nohup ubupods-indicator >/tmp/ubupods-indicator.log 2>&1 &
    echo "  indicator started (log: /tmp/ubupods-indicator.log)"
  fi
fi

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
