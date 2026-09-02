#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
echo "[ubupods] Uninstalling..."

# stop daemon
if systemctl --user list-unit-files librepods.service >/dev/null 2>&1; then
  systemctl --user disable --now librepods.service 2>/dev/null || true
fi

# remove installed files via CMake manifest if present (must run before daemon dir removal)
if [ -f "$ROOT/daemon/build/install_manifest.txt" ]; then
  echo "  removing files from daemon/build/install_manifest.txt..."
  xargs rm -f < "$ROOT/daemon/build/install_manifest.txt" 2>/dev/null || true
else
  # fallback: common prefix install locations
  rm -f ~/.local/bin/librepods ~/.local/bin/librepods-ctl
  rm -f ~/.local/share/applications/me.kavishdevar.librepods.desktop
  rm -f ~/.local/share/icons/hicolor/scalable/apps/librepods.svg
  rm -f ~/.local/share/systemd/user/librepods.service
  systemctl --user daemon-reload 2>/dev/null || true
fi

# indicator + autostart
rm -f ~/.local/bin/ubupods-indicator
rm -f ~/.config/autostart/ubupods-indicator.desktop
pkill -f ubupods-indicator.py 2>/dev/null || true

# extension
rm -rf ~/.local/share/gnome-shell/extensions/ubupods@ubupods

# state + pairing secrets (like upstream Remove)
# Ask before deleting secrets
read -r -p "Remove pairing secrets ~/.config/AirPodsTrayApp and state ~/.local/state/librepods? [y/N] " ans || true
if [[ "$ans" =~ ^[Yy] ]]; then
  rm -rf ~/.config/AirPodsTrayApp ~/.local/state/librepods
  echo "  removed ~/.config/AirPodsTrayApp and ~/.local/state/librepods"
else
  echo "  kept ~/.config/AirPodsTrayApp and ~/.local/state/librepods"
fi

echo "[ubupods] Done. Daemon source still in ./daemon/ — rm -rf it if you want."
