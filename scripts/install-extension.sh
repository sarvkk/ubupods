#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXT_SRC="$ROOT/gnome-extension"
EXT_DST="$HOME/.local/share/gnome-shell/extensions/ubupods@ubupods"

echo "[ubupods] Installing GNOME Shell extension to $EXT_DST..."
mkdir -p "$EXT_DST"
cp -a "$EXT_SRC/metadata.json" "$EXT_SRC/extension.js" "$EXT_SRC/stylesheet.css" "$EXT_SRC/Model.js" "$EXT_DST/"
if [ -f "$EXT_SRC/prefs.js" ]; then cp -a "$EXT_SRC/prefs.js" "$EXT_DST/"; fi

echo "  installed. Enable with:"
echo "    gnome-extensions enable ubupods@ubupods"
echo "  Then logout/login or on X11: Alt+F2 → r"
echo "  Disable: gnome-extensions disable ubupods@ubupods"
echo "  Check: gnome-extensions show ubupods@ubupods"
# try to enable now if shell is running
if command -v gnome-extensions >/dev/null 2>&1; then
  if gnome-extensions enable ubupods@ubupods 2>&1; then
    echo "  enabled."
  else
    echo "  enable failed — try after re-login."
  fi
fi
