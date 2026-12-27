#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/test user" PATH="$tmp:$PATH"
unset DISPLAY WAYLAND_DISPLAY
for command in systemctl pkill; do ln -s /bin/true "$tmp/$command"; done
mkdir -p "$HOME/.local/bin"
echo unrelated > "$HOME/.local/bin/model.py"
for pass in 1 2; do
    ./scripts/install-indicator.sh
    test -x "$HOME/.local/bin/ubupods-indicator"
    cmp indicator/model.py "$HOME/.local/lib/ubupods/model.py"
done
./uninstall.sh </dev/null
test ! -L "$HOME/.local/bin/ubupods-indicator"
test ! -e "$HOME/.config/autostart/ubupods-indicator.desktop"
grep -Fx unrelated "$HOME/.local/bin/model.py"
