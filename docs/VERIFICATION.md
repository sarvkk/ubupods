# Verification for io.github.thisisgm.omapods

You linked `https://plugins.omarchy.org/plugin.html?id=io.github.thisisgm.omapods#verification`.

That link points to a real listing. The ID is `io.github.thisisgm.omapods` and the source is https://github.com/thisisgm/omarchy-pods, currently tagged 1.3.6 with manifest `schemaVersion: 1` and kind `bar-widget`.

The canonical page is https://omarchyplugins.com/plugin.html?id=io.github.thisisgm.omapods. The `plugins.omarchy.org` host is an alias. It sometimes shows stale data. I saw it return "Plugin not found" and "0 community plugins" while `omarchyplugins.com` correctly showed 2028 plugins and the listing. If you hit the empty state, just use the `omarchyplugins.com` URL.

What `#verification` means: it jumps to the verification section. You will see badges for `New` and `Verified` and text that says either "Automated checks passed for the listed commit" or "A marketplace maintainer reviewed the reported capabilities for the listed commit." Both add the same caveat. This is not a security audit. It confirms the manifest and that the commit builds. Plugins run unsandboxed as your user. The marketplace docs say this up front.

If you see "Plugin not found" anyway, it is almost always a cache or fork lag. The registry moved from `omacom` to `HANCORE-linux`. Use the canonical host and the Publish flow at `https://github.com/omacom/omarchy-plugin-marketplace/issues/new?template=submit-plugin.yml` if you need to file.

For ubupods users: we do not use the marketplace at all. I mention verification only to show the upstream is not invented. Ubupods reuses the same daemon from `daemon/UPSTREAM.md` and just swaps the QML panel for a tray indicator and a GNOME extension that both read `$XDG_STATE_HOME/librepods/status.json` and call `librepods-ctl`.

Security is the same either way. The daemon and the UI run as your user, unsandboxed, talking to BlueZ over `$XDG_RUNTIME_DIR/librepods.sock`.
