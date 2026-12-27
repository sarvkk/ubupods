#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$HOME/.local/bin"
DST="$BIN/ubupods-indicator"
echo "[ubupods] Installing indicator to $DST..."
APP="$HOME/.local/lib/ubupods"
mkdir -p "$BIN" "$APP"
install -m 755 "$ROOT/indicator/ubupods-indicator.py" "$APP/ubupods-indicator.py"
install -m 644 "$ROOT/indicator/model.py" "$APP/model.py"
ln -sfnT "$APP/ubupods-indicator.py" "$DST"
mkdir -p "$HOME/.config/autostart"
cat > "$HOME/.config/autostart/ubupods-indicator.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Ubupods Indicator
Comment=AirPods battery + listening modes for Ubuntu (watches librepods status.json)
Exec="$DST"
Icon=audio-headphones
Terminal=false
Categories=Utility;
X-GNOME-Autostart-enabled=true
DESKTOP
echo "  autostart: ~/.config/autostart/ubupods-indicator.desktop"
if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  pkill -u "$UID" -f '^([^ ]*/)?python3 [^ ]*/ubupods-indicator([.]py)?$' 2>/dev/null || true
  LOG="${XDG_STATE_HOME:-$HOME/.local/state}/ubupods/indicator.log"
  mkdir -p "$(dirname "$LOG")"
  (umask 077; exec nohup "$DST" >"$LOG" 2>&1) &
  echo "  started (log: $LOG)"
else
  echo "  no display — will autostart on next login"
fi
