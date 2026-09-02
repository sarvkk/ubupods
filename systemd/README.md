# systemd on Ubuntu

The daemon install drops a user unit to `~/.local/share/systemd/user/librepods.service`. That comes from `daemon/librepods.service`, which is forked from kavishdevar/librepods.

You do not need to touch `/etc`. Ubuntu’s systemd 255 already watches that path.

What it looks like on a fresh Noble install:

```ini
[Unit]
Description=librepods AirPods daemon
After=graphical-session.target
PartOf=graphical-session.target

[Service]
Type=simple
Environment=QT_LOGGING_RULES=openpods.debug=false
ExecStart=%h/.local/bin/librepods --headless
Restart=on-failure
RestartSec=5
UMask=0077
StateDirectory=librepods
StateDirectoryMode=0700
ConfigurationDirectory=AirPodsTrayApp
ConfigurationDirectoryMode=0700
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=%t
...
[Install]
WantedBy=graphical-session.target
```

`--headless` keeps it small. No tray, no QML engine. The status file and the socket are created with owner-only permissions, which is good because they carry your AirPods pairing secrets.
