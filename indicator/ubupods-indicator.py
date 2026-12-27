#!/usr/bin/env python3
"""
Ubupods indicator for Ubuntu 24.04 — tray for AirPods.

I rewrote this menu three times. First version was just text labels.
Second tried to put progress bars inside the menu and the DBus bridge ate them.
This one sticks to what AppIndicators actually export: icons, markup, and toggles.
It looks decent in the shell popup and doesn't fight Yaru.

Watches the same status.json as the Omarchy widget, calls the same librepods-ctl.
"""

import os
from html import escape
import sys
import json
import threading
import subprocess
import signal

import gi
_has_gui = True
_gui_error = None
AppIndicator = None
Gtk = None
GLib = None
Gio = None
try:
    gi.require_version("Gtk", "3.0")
    from gi.repository import Gtk as _Gtk, GLib as _GLib, Gio as _Gio
    Gtk, GLib, Gio = _Gtk, _GLib, _Gio
    try:
        gi.require_version("AyatanaAppIndicator3", "0.1")
        from gi.repository import AyatanaAppIndicator3 as _AI
        AppIndicator = _AI
    except ValueError:
        try:
            gi.require_version("AppIndicator3", "0.1")
            from gi.repository import AppIndicator3 as _AI2
            AppIndicator = _AI2
        except ValueError as e:
            _has_gui = False
            _gui_error = str(e)
except Exception as e:
    _has_gui = False
    _gui_error = str(e)
    try:
        if GLib is None:
            gi.require_version("GLib", "2.0")
            from gi.repository import GLib as _GLib2
            GLib = _GLib2
    except Exception:
        pass
    try:
        if Gio is None:
            from gi.repository import Gio as _Gio2
            Gio = _Gio2
    except Exception:
        pass

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
try:
    import model as Model
except ImportError:
    from indicator import model as Model  # type: ignore

APP_ID = "ubupods"
SETTLE_HOLD_MS = 4000
ACTION_STATUS_MS = 2200

XDG_STATE_HOME = os.environ.get("XDG_STATE_HOME") or os.path.join(os.environ.get("HOME", "/tmp"), ".local/state")
STATE_PATH = os.path.join(XDG_STATE_HOME, "librepods/status.json")
CTL_PATH_ENV = os.environ.get("UBUPODS_CTL") or ""

def ctl_path() -> str:
    if CTL_PATH_ENV:
        return CTL_PATH_ENV
    for p in ["/usr/local/bin/librepods-ctl", os.path.expanduser("~/.local/bin/librepods-ctl"), "librepods-ctl"]:
        if p == "librepods-ctl":
            return p
        if os.path.exists(p):
            return p
    return "librepods-ctl"

def xdg_runtime_sock() -> str:
    rt = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    return os.path.join(rt, "librepods.sock")

# --- icons and styling -------------------------------------------------

def battery_icon(level: int, charging: bool) -> str:
    if level == Model.LEVEL_UNKNOWN:
        return "battery-missing-symbolic"
    if charging:
        if level >= 90:
            return "battery-full-charging-symbolic"
        if level >= 60:
            return "battery-good-charging-symbolic"
        if level >= 30:
            return "battery-low-charging-symbolic"
        return "battery-caution-charging-symbolic"
    else:
        if level >= 90:
            return "battery-full-symbolic"
        if level >= 60:
            return "battery-good-symbolic"
        if level >= 30:
            return "battery-good-symbolic"
        if level >= 15:
            return "battery-low-symbolic"
        if level >= 5:
            return "battery-caution-symbolic"
        return "battery-empty-symbolic"

def tray_icon_name(has_airpods: bool, has_battery: bool, low: bool, charging: bool) -> str:
    # Yaru has good symbolic headphones; keep it simple and let the label carry battery
    if not has_airpods and not has_battery:
        return "audio-headphones-symbolic"
    if low:
        return "battery-caution-symbolic"
    if charging:
        return "audio-headphones-symbolic"
    return "audio-headphones-symbolic"

def markup_battery(label: str, level: int, charging: bool, meta: str) -> str:
    value = Model.level_text(level) if level != Model.LEVEL_UNKNOWN else "Unavailable"
    details = [meta] if meta else []
    if charging and "Charging" not in details:
        details.append("Charging")
    elif not charging and 0 <= level <= 20:
        details.append("Low")
    suffix = "  ·  " + " · ".join(details) if details else ""
    return f"{label}   <b>{value}</b>{escape(suffix)}"


def markup_section(text: str) -> str:
    return f'<span size="small" weight="bold" letter_spacing="600">{text.upper()}</span>'


class UbupodsIndicator:
    def __init__(self):
        # subtle: use symbolic icon, let the shell recolor it
        self.indicator = AppIndicator.Indicator.new(APP_ID, "audio-headphones-symbolic", AppIndicator.IndicatorCategory.HARDWARE)
        self.indicator.set_status(AppIndicator.IndicatorStatus.ACTIVE)
        self.indicator.set_title("Ubupods")
        self.menu = Gtk.Menu()
        self.indicator.set_menu(self.menu)

        # try to load a tiny CSS tweak for when the menu is rendered as Gtk (not Shell)
        try:
            from gi.repository import Gdk
            css = b"""
            menu { padding: 6px; }
            menuitem { padding: 6px 12px; border-radius: 6px; }
            menuitem:disabled { color: alpha(@theme_fg_color, 0.85); }
            separator { margin: 6px 8px; }
            """
            prov = Gtk.CssProvider()
            prov.load_from_data(css)
            Gtk.StyleContext.add_provider_for_screen(
                Gdk.Screen.get_default(),
                prov, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
            )
        except Exception:
            pass

        self.daemon_reachable = False
        self.connected = False
        self.device_name = ""
        self.model_name = ""
        self.is_pro_series = False
        self.is_headset = False
        self.supports_noise_off = True
        self.supports_noise_control = True
        self.supports_adaptive = False
        self.supports_ca = False
        self.supports_onebud = False
        self.noise_mode = Model.NOISE_UNKNOWN
        self.adaptive_level = 0
        self.onebud = False
        self.ca = False
        self.ear_behavior = Model.EAR_PAUSE_ONE_OUT
        self.lid_state = Model.LID_UNKNOWN
        self.schema_unsupported = False
        self.left = Model.default_pod()
        self.right = Model.default_pod()
        self.case_bat = {"level": Model.LEVEL_UNKNOWN, "charging": False}
        self.headset = {"level": Model.LEVEL_UNKNOWN, "charging": False}
        self.last_error = ""
        self.action_status = ""
        self.has_battery = False
        self.has_airpods = False
        self._pending_field = ""
        self._pending_value = None
        self._pending_timer = None
        self._action_timer = None
        self._queued = None
        self._busy = False
        self.hide_when_disconnected = os.environ.get("UBUPODS_HIDE_WHEN_DISCONNECTED", "1") not in ("0", "false", "no")
        self.monitor = None
        self._setup_monitor()
        self._load_status()
        self._rebuild_menu()
        GLib.timeout_add(2000, self._periodic_refresh)

    def _setup_monitor(self):
        state_file = Gio.File.new_for_path(STATE_PATH)
        parent = Gio.File.new_for_path(os.path.dirname(STATE_PATH))
        try:
            self.monitor = parent.monitor_directory(Gio.FileMonitorFlags.NONE, None)
            self.monitor.connect("changed", self._on_dir_changed)
            try:
                fm = state_file.monitor_file(Gio.FileMonitorFlags.NONE, None)
                fm.connect("changed", lambda *a: GLib.idle_add(self._load_status))
                self._file_monitor = fm
            except Exception:
                self._file_monitor = None
        except Exception as e:
            print(f"[ubupods] monitor setup failed: {e}", file=sys.stderr)

    def _on_dir_changed(self, mon, f, other, evt):
        try:
            if f.get_path() == STATE_PATH or (other and other.get_path() == STATE_PATH):
                GLib.idle_add(self._load_status)
            elif f.get_basename() == "status.json":
                GLib.idle_add(self._load_status)
        except Exception:
            pass
        if evt in (Gio.FileMonitorEvent.CREATED, Gio.FileMonitorEvent.DELETED, Gio.FileMonitorEvent.CHANGES_DONE_HINT, Gio.FileMonitorEvent.MOVED_IN, Gio.FileMonitorEvent.MOVED_OUT):
            GLib.idle_add(self._load_status)

    def _periodic_refresh(self):
        self._load_status()
        return True

    def _load_status(self, *a):
        try:
            if not os.path.exists(STATE_PATH):
                self._state_gone()
                self._rebuild_menu()
                return False
            with open(STATE_PATH, "r", encoding="utf-8") as f:
                raw = f.read()
            self._apply_line(raw)
        except Exception as e:
            self.last_error = Model.elide_error(str(e))
            self.daemon_reachable = True
        self._rebuild_menu()
        return False

    def _apply_line(self, raw: str):
        status = Model.parse_status(raw)
        if not status["ok"]:
            self.daemon_reachable = True
            self.connected = False
            self.schema_unsupported = status["schemaTooNew"]
            self.last_error = status["lastError"]
            self.has_airpods = False
            self.has_battery = False
            return
        self.daemon_reachable = True
        self.schema_unsupported = False
        self.last_error = ""
        self._apply_status(status)

    def _state_gone(self):
        self.daemon_reachable = False
        self.connected = False
        self.schema_unsupported = False
        self.last_error = ""
        self.has_airpods = False
        self.has_battery = False

    def _apply_status(self, s):
        self.connected = s["connected"]
        self.device_name = s["deviceName"]
        self.model_name = s["modelName"]
        self.is_pro_series = s["isProSeries"]
        self.is_headset = s["isHeadset"]
        self.supports_noise_off = s["supportsNoiseOff"]
        self.supports_noise_control = s["supportsNoiseControl"]
        self.supports_adaptive = s["supportsAdaptive"]
        self.supports_ca = s["supportsConversationalAwareness"]
        self.supports_onebud = s["supportsOneBudANC"]
        self.left = s["left"]
        self.right = s["right"]
        self.case_bat = s["caseBattery"]
        self.headset = s["headset"]
        self.lid_state = s["lidState"]
        self.noise_mode = self._settle("noiseMode", s["noiseMode"])
        self.adaptive_level = self._settle("adaptiveNoiseLevel", s["adaptiveNoiseLevel"])
        self.onebud = self._settle("oneBudANC", s["oneBudANC"])
        self.ca = self._settle("conversationalAwareness", s["conversationalAwareness"])
        self.ear_behavior = self._settle("earDetectionBehavior", s["earDetectionBehavior"])
        self.has_airpods = self.daemon_reachable and self.connected
        if self.is_headset:
            self.has_battery = self.daemon_reachable and self.headset["level"] != Model.LEVEL_UNKNOWN
        else:
            self.has_battery = self.daemon_reachable and (
                self.left["level"] != Model.LEVEL_UNKNOWN
                or self.right["level"] != Model.LEVEL_UNKNOWN
                or self.case_bat["level"] != Model.LEVEL_UNKNOWN
            )

    def _settle(self, field, reported):
        if self._pending_field != field:
            return reported
        if reported == self._pending_value:
            self._clear_pending()
            return reported
        return self._pending_value

    def _clear_pending(self):
        self._pending_field = ""
        self._pending_value = None
        if self._pending_timer:
            GLib.source_remove(self._pending_timer)
            self._pending_timer = None

    def _send(self, verb: str, field: str, optimistic):
        if not verb:
            return
        if self._busy:
            self._queued = (verb, field, optimistic)
            self._pending_field = field
            self._pending_value = optimistic
            setattr(self, self._field_attr(field), optimistic)
            self._arm_settle()
            self._rebuild_menu()
            return
        self._pending_field = field
        self._pending_value = optimistic
        setattr(self, self._field_attr(field), optimistic)
        self._arm_settle()
        self._busy = True
        self._rebuild_menu()
        threading.Thread(target=self._run_ctl, args=(verb, field), daemon=True).start()

    def _field_attr(self, field):
        return {
            "noiseMode": "noise_mode",
            "adaptiveNoiseLevel": "adaptive_level",
            "oneBudANC": "onebud",
            "conversationalAwareness": "ca",
            "earDetectionBehavior": "ear_behavior",
        }.get(field, field)

    def _arm_settle(self):
        if self._pending_timer:
            GLib.source_remove(self._pending_timer)
        self._pending_timer = GLib.timeout_add(SETTLE_HOLD_MS, self._on_settle_timeout)

    def _on_settle_timeout(self):
        self._clear_pending()
        self._load_status()
        return False

    def _run_ctl(self, verb, field):
        try:
            cp = ctl_path()
            result = subprocess.run([cp, verb], capture_output=True, text=True, timeout=5)
            if result.returncode != 0:
                err = (result.stderr or result.stdout or "librepods-ctl rejected the command").strip()
                GLib.idle_add(self._on_ctl_error, Model.elide_error(err))
        except FileNotFoundError:
            GLib.idle_add(self._on_ctl_error, f"{ctl_path()} not found — run setup.sh")
        except subprocess.TimeoutExpired:
            GLib.idle_add(self._on_ctl_error, "librepods-ctl timed out")
        except Exception as e:
            GLib.idle_add(self._on_ctl_error, Model.elide_error(str(e)))
        finally:
            def done():
                self._busy = False
                if self._queued:
                    nxt = self._queued
                    self._queued = None
                    self._send(*nxt)
                else:
                    self._rebuild_menu()
                return False
            GLib.idle_add(done)

    def _on_ctl_error(self, msg):
        self._clear_pending()
        self._load_status()
        self._queued = None
        self.action_status = msg
        if self._action_timer:
            GLib.source_remove(self._action_timer)
        self._action_timer = GLib.timeout_add(ACTION_STATUS_MS, self._clear_action)
        self._rebuild_menu()
        return False

    def _clear_action(self):
        self.action_status = ""
        if self._action_timer:
            GLib.source_remove(self._action_timer)
            self._action_timer = None
        self._rebuild_menu()
        return False

    def available_modes(self):
        return Model.available_modes(self.supports_noise_control, self.supports_noise_off, self.supports_adaptive)

    def set_noise_mode(self, mode):
        if mode not in self.available_modes():
            return
        self._send(Model.noise_mode_verb(mode), "noiseMode", mode)

    def cycle_noise_mode(self):
        if not self.has_airpods:
            return
        modes = self.available_modes()
        if not modes:
            return
        try:
            at = modes.index(self.noise_mode)
        except ValueError:
            at = -1
        nxt = modes[0] if at < 0 else modes[(at + 1) % len(modes)]
        self.set_noise_mode(nxt)

    def set_adaptive_level(self, level):
        clamped = max(0, min(100, int(round(level))))
        self._send(f"adaptive:{clamped}", "adaptiveNoiseLevel", clamped)

    def set_ca(self, enabled):
        self._send("ca:on" if enabled else "ca:off", "conversationalAwareness", enabled)

    def set_onebud(self, enabled):
        self._send("onebud:on" if enabled else "onebud:off", "oneBudANC", enabled)

    def set_ear(self, behavior):
        self._send(Model.ear_detection_verb(behavior), "earDetectionBehavior", behavior)

    def cycle_ear(self):
        self.set_ear((self.ear_behavior + 1) % Model.EAR_BEHAVIOR_COUNT)

    # --- menu helpers -------------------------------------------------
    def _add_item(self, label_markup, icon_name=None, sensitive=True, callback=None, tooltip=None):
        # Use ImageMenuItem when we have an icon, otherwise plain MenuItem.
        # This exports nicely over DBusMenu and the shell shows the icon.
        if icon_name:
            item = Gtk.ImageMenuItem()
            # Gtk.ImageMenuItem is deprecated but still the only way to get icon+label reliably
            img = Gtk.Image.new_from_icon_name(icon_name, Gtk.IconSize.MENU)
            item.set_image(img)
            item.set_always_show_image(True)
            lbl = item.get_child()
            if isinstance(lbl, Gtk.Label):
                lbl.set_markup(label_markup)
                lbl.set_halign(Gtk.Align.START)
            else:
                # fallback: set label directly
                item.set_label(label_markup)
                # try to force markup
                for ch in item.get_children():
                    if isinstance(ch, Gtk.Label):
                        ch.set_markup(label_markup)
        else:
            item = Gtk.MenuItem()
            # create a label with markup inside
            lbl = Gtk.Label()
            lbl.set_markup(label_markup)
            lbl.set_halign(Gtk.Align.START)
            lbl.set_use_markup(True)
            item.add(lbl)
        item.set_sensitive(sensitive)
        if tooltip:
            item.set_tooltip_text(tooltip)
        if callback:
            item.connect("activate", lambda _: callback())
        item.show_all()
        self.menu.append(item)
        return item

    def _choice(self, menu, label, active, callback, radio=False):
        # Native labels survive export through DBusMenu. Draw radio indicators
        # without GTK auto-selecting the first mode while status is unknown.
        item = Gtk.CheckMenuItem.new_with_label(label)
        item.set_draw_as_radio(radio)
        item.set_active(active)
        item.set_sensitive(not self._busy)
        def activate(widget):
            if radio and not widget.get_active():
                with widget.handler_block(handler):
                    widget.set_active(True)
                return
            callback(widget.get_active())

        handler = item.connect("activate", activate)
        menu.append(item)
        return item

    def _submenu(self, title):
        item = Gtk.MenuItem.new_with_label(title)
        sub = Gtk.Menu()
        item.set_submenu(sub)
        item.set_sensitive(not self._busy)
        self.menu.append(item)
        return sub

    def _add_header(self, markup):
        item = Gtk.MenuItem()
        lbl = Gtk.Label()
        lbl.set_markup(markup)
        lbl.set_halign(Gtk.Align.START)
        item.add(lbl)
        item.set_sensitive(False)
        # make header non-selectable but still visible
        item.show_all()
        self.menu.append(item)
        return item

    def _add_sep(self):
        s = Gtk.SeparatorMenuItem()
        s.show()
        self.menu.append(s)

    # --- main rebuild -----------------------------------------------
    def _rebuild_menu(self):
        # Preserve keyboard focus and open submenus across identical status polls.
        signature = (
            self.hide_when_disconnected, self.daemon_reachable, self.has_airpods, self.has_battery,
            self.connected, self.device_name, self.model_name, self.is_headset, self.lid_state,
            tuple(tuple(p.items()) for p in (self.left, self.right, self.case_bat, self.headset)),
            tuple(self.available_modes()), self.noise_mode, self.adaptive_level,
            self.supports_ca, self.ca, self.supports_onebud, self.onebud, self.ear_behavior,
            self._busy, self.schema_unsupported, self.last_error, self.action_status,
        )
        if signature == getattr(self, "_menu_signature", None):
            return
        visible = (not self.hide_when_disconnected) or self.has_airpods or self.has_battery
        try:
            self.indicator.set_status(
                AppIndicator.IndicatorStatus.ACTIVE if visible else AppIndicator.IndicatorStatus.PASSIVE
            )
        except Exception:
            pass

        # tray title and icon — keep label short, icon dynamic
        try:
            low = False
            charging_any = False
            if self.has_airpods and not self.is_headset:
                low = any(p["level"] != Model.LEVEL_UNKNOWN and p["level"] <= 20 and not p["charging"] for p in [self.left, self.right])
                charging_any = any(p["charging"] for p in [self.left, self.right, self.case_bat])
            elif self.has_airpods and self.is_headset:
                low = self.headset["level"] != Model.LEVEL_UNKNOWN and self.headset["level"] <= 20 and not self.headset["charging"]
                charging_any = self.headset["charging"]

            icon = tray_icon_name(self.has_airpods, self.has_battery, low, charging_any)
            self.indicator.set_icon_full(icon, "AirPods")
            # attention icon for low battery when not charging
            if low and self.has_airpods:
                self.indicator.set_status(AppIndicator.IndicatorStatus.ATTENTION)

            def reading(prefix, pod):
                if pod["level"] == Model.LEVEL_UNKNOWN:
                    return ""
                return prefix + Model.level_text(pod["level"]) + ("⚡" if pod["charging"] else "")

            if self.is_headset:
                label = reading("", self.headset)
            else:
                label = "  ".join(filter(None, [reading("L ", self.left), reading("R ", self.right)]))
                if not label:
                    label = reading("Case ", self.case_bat)
            self.indicator.set_label(label if self.has_battery else "", "")
        except Exception:
            pass

        for ch in self.menu.get_children():
            self.menu.remove(ch)

        title = (self.device_name or self.model_name) if self.has_airpods or self.has_battery else ""
        title = title or "AirPods"
        if self.schema_unsupported:
            status = "Update required"
        elif not self.daemon_reachable:
            status = "Service offline"
        elif self.has_airpods:
            status = "Connected"
        else:
            status = "Nearby" if self.has_battery else "Disconnected"
        self._add_item(f"<b>{escape(title)}</b>  ·  {status}",
                       icon_name="audio-headset-symbolic" if self.is_headset else "audio-headphones-symbolic",
                       sensitive=False)
        error = self.action_status or self.last_error
        if error:
            self._add_item(escape(error), icon_name="dialog-warning-symbolic", sensitive=False)
        if not self.daemon_reachable and not self.schema_unsupported:
            self._add_header("Run systemctl --user start librepods.service")
        elif not self.connected and not self.schema_unsupported:
            self._add_header("Connect in Bluetooth settings to change controls")

        # ----- battery — now with icons and color, not just numbers -----
        if self.has_battery:
            self._add_sep()
            self._add_header(markup_section("Battery"))

            if self.is_headset:
                lvl = self.headset["level"]
                icon = battery_icon(lvl, self.headset["charging"])
                meta = "Charging" if self.headset["charging"] else ""
                self._add_item(markup_battery("Headphones", lvl, self.headset["charging"], meta), icon_name=icon, sensitive=False)
            else:
                # Left
                lvl = self.left["level"]
                meta = Model.pod_meta(self.left)
                # Lid text belongs to case, not pods
                self._add_item(markup_battery("Left", lvl, self.left["charging"], meta), icon_name=battery_icon(lvl, self.left["charging"]), sensitive=False)
                # Right
                lvl = self.right["level"]
                meta = Model.pod_meta(self.right)
                self._add_item(markup_battery("Right", lvl, self.right["charging"], meta), icon_name=battery_icon(lvl, self.right["charging"]), sensitive=False)
                # Case — lid state matters here, and case often reports 0 when not near
                lvl = self.case_bat["level"]
                if lvl == 0 and not self.case_bat["charging"] and self.lid_state == Model.LID_UNKNOWN:
                    # don't show a scary 0% when the case just isn't reporting
                    self._add_item(markup_battery("Case", Model.LEVEL_UNKNOWN, False, Model.lid_text(self.lid_state)), icon_name="battery-missing-symbolic", sensitive=False)
                else:
                    meta = Model.lid_text(self.lid_state) or ("Charging" if self.case_bat["charging"] else "")
                    self._add_item(markup_battery("Case", lvl, self.case_bat["charging"], meta), icon_name=battery_icon(lvl, self.case_bat["charging"]), sensitive=False)

        # ----- listening modes — radio group with icons, like the Omarchy rows -----
        modes = self.available_modes()
        modes_visible = self.has_airpods and len(modes) > 0
        if modes_visible:
            self._add_sep()
            self._add_header(markup_section("Listening mode"))
            for mode in modes:
                self._choice(self.menu, Model.noise_mode_name(mode), mode == self.noise_mode,
                             lambda _, m=mode: self.set_noise_mode(m), radio=True)

            if self.supports_adaptive and self.noise_mode == Model.NOISE_ADAPTIVE:
                level = self.adaptive_level
                sub = self._submenu(f"Adaptive level  ·  {level}%")
                for delta in (-5, 5):
                    item = Gtk.MenuItem.new_with_label("Decrease by 5%" if delta < 0 else "Increase by 5%")
                    item.set_sensitive(level > 0 if delta < 0 else level < 100)
                    item.connect("activate", lambda _, d=delta: self.set_adaptive_level(level + d))
                    sub.append(item)
                sub.append(Gtk.SeparatorMenuItem())
                for preset in range(0, 101, 25):
                    self._choice(sub, f"{preset}%", preset == level,
                                 lambda _, v=preset: self.set_adaptive_level(v), radio=True)

        if self.has_airpods:
            self._add_sep()
            self._add_header(markup_section("Playback"))
            if self.supports_ca:
                self._choice(self.menu, "Conversation awareness", self.ca, self.set_ca)
            if self.supports_onebud:
                self._choice(self.menu, "Noise cancellation with one earbud", self.onebud, self.set_onebud)
            sub = self._submenu("Ear detection  ·  " + Model.ear_detection_name(self.ear_behavior))
            for behavior in range(Model.EAR_BEHAVIOR_COUNT):
                self._choice(sub, Model.ear_detection_name(behavior), behavior == self.ear_behavior,
                             lambda _, b=behavior: self.set_ear(b), radio=True)

        self._add_sep()
        self._add_item("Refresh", icon_name="view-refresh-symbolic", callback=self._load_status)
        self._add_item("Quit indicator", icon_name="application-exit-symbolic", callback=Gtk.main_quit)
        self.menu.show_all()
        self._menu_signature = signature
        return

def print_status_json():
    import pathlib
    p = pathlib.Path(STATE_PATH)
    if not p.exists():
        print(json.dumps({"ok": False, "error": f"no file at {STATE_PATH}", "daemonReachable": False}, indent=2))
        return
    raw = p.read_text(encoding="utf-8", errors="replace")
    s = Model.parse_status(raw)
    out = {
        "raw": raw[:500],
        "parsed": s,
        "paths": {"state": STATE_PATH, "ctl": ctl_path(), "sock": xdg_runtime_sock()},
    }
    print(json.dumps(out, indent=2, ensure_ascii=False))

def main():
    import argparse
    ap = argparse.ArgumentParser(description="Ubupods indicator — AirPods tray for Ubuntu 24.04 (watches librepods status.json)")
    ap.add_argument("--status", action="store_true", help="Print parsed status.json and exit (no GUI)")
    ap.add_argument("--check", action="store_true", help="Check dependencies and paths, then exit")
    ap.add_argument("--hide-when-disconnected", dest="hide", action="store_true", help="Force hide when disconnected (default)")
    ap.add_argument("--show-when-disconnected", dest="hide", action="store_false", help="Keep icon visible when disconnected")
    ap.set_defaults(hide=None)
    args = ap.parse_args()

    if args.status:
        print_status_json()
        return
    if args.check:
        print(f"STATE_PATH: {STATE_PATH} {'exists' if os.path.exists(STATE_PATH) else 'missing'}")
        print(f"CTL: {ctl_path()} {'exists' if os.path.exists(ctl_path()) or ctl_path()=='librepods-ctl' else 'missing'}")
        print(f"SOCK: {xdg_runtime_sock()} {'exists' if os.path.exists(xdg_runtime_sock()) else 'missing'}")
        try:
            import gi
            print("PyGObject: ok")
            print("AyatanaAppIndicator3: ok" if AppIndicator else "missing")
        except Exception as e:
            print(f"PyGObject error: {e}")
        for cmd in ["cmake", "ninja", "pkg-config"]:
            print(f"{cmd}: {'found' if os.system(f'which {cmd} >/dev/null 2>&1')==0 else 'missing'}")
        if os.path.exists(STATE_PATH):
            print_status_json()
        return

    signal.signal(signal.SIGINT, lambda *a: Gtk.main_quit())
    signal.signal(signal.SIGTERM, lambda *a: Gtk.main_quit())
    os.makedirs(os.path.dirname(STATE_PATH), exist_ok=True)
    if args.hide is not None:
        os.environ["UBUPODS_HIDE_WHEN_DISCONNECTED"] = "1" if args.hide else "0"
    ind = UbupodsIndicator()
    if args.hide is not None:
        ind.hide_when_disconnected = args.hide
        ind._rebuild_menu()
    try:
        Gtk.main()
    except KeyboardInterrupt:
        pass

if __name__ == "__main__":
    main()
