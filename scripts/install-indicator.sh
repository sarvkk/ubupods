#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$HOME/.local/bin"
DST="$BIN/ubupods-indicator"
echo "[ubupods] Installing indicator to $DST..."
mkdir -p "$BIN"
install -m 755 "$ROOT/indicator/ubupods-indicator.py" "$DST"
install -m 644 "$ROOT/indicator/model.py" "$BIN/model.py"
mkdir -p "$HOME/.config/autostart"
cat > "$HOME/.config/autostart/ubupods-indicator.desktop" <<'DESKTOP'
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
if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  pkill -f ubupods-indicator.py 2>/dev/null || true
  nohup ubupods-indicator >/tmp/ubupods-indicator.log 2>&1 &
  echo "  started (log: /tmp/ubupods-indicator.log)"
else
  echo "  no display — will autostart on next login"
fi
