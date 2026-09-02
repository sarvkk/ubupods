# ubupods - AirPods on Ubuntu 24.04

I wanted the AirPods stuff I saw on Omarchy on my actual Ubuntu machine. Omarchy-pods is great, but it is a Quickshell bar widget. It does not run on GNOME. So I ported it.

This is an Ubuntu 24.04 port of [thisisgm/omarchy-pods](https://github.com/thisisgm/omarchy-pods) (`io.github.thisisgm.omapods`). Same daemon, different UI.

Omarchy-pods shows battery per pod, listening modes, adaptive level, conversation awareness, one-bud ANC, ear detection. All through a little C++ daemon called librepods that talks Apple’s AAP protocol over Bluetooth. BlueZ alone cannot give you those numbers. The upstream widget just happens to be tied to Omarchy’s bar. I kept the hard part and rewrote the panel.

What changes:

Omarchy uses `omarchy plugin add` and `pacman -S qt6-connectivity` and a QML panel that watches `$XDG_STATE_HOME/librepods/status.json`. Here you run `./setup.sh`, which does `apt install` and `cmake -S daemon -B daemon/build -G Ninja` into `~/.local`. The panel becomes a tray indicator at `indicator/ubupods-indicator.py` that watches the same `status.json` and calls the same `librepods-ctl`. There is also an optional GNOME Shell extension in `gnome-extension/` if you want an icon in the top bar instead of the tray. The systemd unit is the same file, just installed to `~/.local/share/systemd/user/` where systemd 255 on Noble already looks.

Credit where it is due. The daemon is Kavish Devar’s [librepods](https://github.com/kavishdevar/librepods). He reverse engineered the AAP bits and the BLE battery path. The copy in `daemon/` is a patched fork that adds the status file, the `status` and `ca:` and `onebud:` and `adaptive:` verbs, and the Pro 3 and Max 2 models. See `daemon/UPSTREAM.md` for the exact fork point.

## Verification for the original plugin

You linked `https://plugins.omarchy.org/plugin.html?id=io.github.thisisgm.omapods#verification`.

That ID is `io.github.thisisgm.omapods`. The real listing lives at `https://omarchyplugins.com/plugin.html?id=io.github.thisisgm.omapods`. `plugins.omarchy.org` is an alias that sometimes lags. If you see "Plugin not found" or "0 community plugins" there, try the `omarchyplugins.com` host. When I checked it showed 2028 plugins and the listing was there, version 1.3.6, manifest `schemaVersion: 1`, kind `bar-widget`.

The `#verification` part just scrolls to the badge that says `Verified`. That means either automated checks passed or a maintainer glanced at the commit. It is not a security audit. The marketplace is clear about this. Plugins run unsandboxed as your user, marketplace or not.

## What you get

No polling. The daemon writes one JSON line when something changes and deletes the file when it stops.

Battery for left, right and case. On AirPods Max it is just the one headphone battery, no case row. Charging and in-ear show up next to the percent. BlueZ `org.bluez.Battery1` will not tell you this.

Listening modes filtered to what you actually own. Regular AirPods 4 have no modes. Pro 3 has no Off mode. Adaptive only appears on H2 hardware that can do it. The panel does not guess.

Adaptive noise level, but only while you are in Adaptive mode.

Conversation awareness and one-bud ANC, again only when the hardware reports it.

Ear detection. Pause when one pod is out, both out, or never.

Case lid state when the case has advertised it. Icons try to match the hardware family, buds or pro or max.

## Requirements

Ubuntu 24.04 LTS, GNOME 46, systemd 255, Qt 6.4, Python 3.12. That is just what Noble ships. I tested there.

AirPods paired the normal way in Settings then Bluetooth.

Build stuff that `setup.sh` installs for you: cmake, ninja-build, qt6-base-dev, qt6-connectivity-dev, qt6-declarative-dev, qt6-tools-dev, pkg-config, libpulse-dev, libssl-dev.

For the tray you also need gir1.2-ayatanaappindicator3-0.1, python3-gi and python3-gi-cairo.

## Quick install

```bash
git clone https://github.com/<you>/ubupods.git
cd ubupods
./setup.sh
```

What that script does, step by step:

It runs `sudo apt update` and installs anything missing. It checks if `daemon/CMakeLists.txt` exists and if not it clones `thisisgm/omarchy-pods` to a temp dir to copy the daemon. Then it builds with cmake and ninja and installs to `~/.local`. After that it does `systemctl --user daemon-reload` and `enable --now librepods.service`. The service is bound to `graphical-session.target` so it comes back after reboot. Then it drops the indicator to `~/.local/bin/ubupods-indicator` and adds an autostart file at `~/.config/autostart/ubupods-indicator.desktop`. It will ask if you also want the GNOME extension.

When it is done, pair your AirPods. The icon stays hidden until they connect. That matches upstream `hideWhenDisconnected`.

### If you want to build the daemon by hand

```bash
sudo apt install cmake ninja-build qt6-base-dev qt6-connectivity-dev qt6-declarative-dev qt6-tools-dev pkg-config libpulse-dev libssl-dev

if [ ! -f daemon/CMakeLists.txt ]; then
  git clone --depth 1 https://github.com/thisisgm/omarchy-pods /tmp/omarchy-pods
  cp -a /tmp/omarchy-pods/daemon ./daemon
fi

cmake -S daemon -B daemon/build -G Ninja -DBUILD_TESTING=OFF
cmake --build daemon/build
cmake --install daemon/build --prefix ~/.local
systemctl --user daemon-reload
systemctl --user enable --now librepods.service
systemctl --user status librepods.service
```

The daemon writes to `$XDG_STATE_HOME/librepods/status.json` and listens on `$XDG_RUNTIME_DIR/librepods.sock`. Ubuntu already puts `~/.local/bin` on PATH, so both the indicator and the extension find `librepods-ctl` without extra config.

## How to use it

### Tray indicator, the default

The indicator watches the status file with inotify. No polling, no background CPU when idle. When the file changes it rebuilds the menu.

You will see battery, listening mode with only the modes your device has, adaptive level with plus and minus five percent, toggles for conversation awareness and one-bud ANC, and ear detection. Errors show right in the menu so you can see why a command failed.

It calls `librepods-ctl` under the hood. `noise:off`, `noise:anc`, `noise:transparency`, `noise:adaptive`, `adaptive:N`, `ca:on/off`, `onebud:on/off`, `ear:one/both/off`. Right click on the tray cycles the listening mode, same as the Omarchy widget.

It autostarts via `~/.config/autostart/ubupods-indicator.desktop`. You can turn that off in Startup Applications, or just delete the file.

There is a hidden debug helper too. Try `ubupods-indicator --status` to dump the parsed JSON without opening the tray. `ubupods-indicator --check` tells you if dependencies are missing.

### GNOME Shell extension, optional

If you miss having it right in the top bar:

```bash
./scripts/install-extension.sh
gnome-extensions enable ubupods@ubupods
```

You may need to log out and back in. On X11, Alt+F2 then `r` sometimes does it. I built this for GNOME 46. It may work on 47 and 48 but I have not chased every shell change.

## How it works

Same idea as upstream. `librepods --headless` runs as a user systemd service. It writes `status.json` on change and removes it on exit. The indicator and the extension just watch that file. Neither talks to Bluetooth itself. If `librepods-ctl` is missing or the daemon is not running, you get a one line message instead of a blank menu.

## Debugging

```bash
systemctl --user status librepods.service
journalctl --user -u librepods.service -f
cat ~/.local/state/librepods/status.json | python3 -m json.tool
librepods-ctl status | python3 -m json.tool
bluetoothctl devices
bluetoothctl info <MAC>
```

One gotcha I ran into. If the headset profiles disappear but A2DP still plays, BlueZ lost the HFP connection. Reconnect that profile:

```bash
busctl call org.bluez /org/bluez/hci0/dev_<MAC> org.bluez.Device1 ConnectProfile s 0000111e-0000-1000-8000-00805f9b34fb
```

## Remove

```bash
./uninstall.sh
```

Or by hand:

```bash
systemctl --user disable --now librepods.service
xargs rm -f < daemon/build/install_manifest.txt 2>/dev/null || rm -f ~/.local/bin/librepods ~/.local/bin/librepods-ctl
rm -rf ~/.config/AirPodsTrayApp ~/.local/state/librepods
rm -f ~/.local/bin/ubupods-indicator ~/.config/autostart/ubupods-indicator.desktop
rm -rf ~/.local/share/gnome-shell/extensions/ubupods@ubupods
```

## Credits

The daemon is [kavishdevar/librepods](https://github.com/kavishdevar/librepods) by Kavish Devar. The Omarchy widget and the patched daemon are [thisisgm/omarchy-pods](https://github.com/thisisgm/omarchy-pods) by GM. Upstream is MIT for the widget and GPL-3.0 for the daemon. This repo is MIT for new code in `indicator/`, `gnome-extension/`, `scripts/` and `setup.sh`. `daemon/` stays GPL-3.0.

## License

New code here is MIT. See `LICENSE`. The daemon is GPL-3.0, see `daemon/LICENSE` and `daemon/UPSTREAM.md`. Shipping both together is aggregation, not a combined work.
