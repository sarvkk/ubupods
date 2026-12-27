"""Run with a GTK display or xvfb-run -a /usr/bin/python3 tests/test_menu.py."""
from pathlib import Path
import runpy
import unittest
from unittest.mock import MagicMock, patch

module = runpy.run_path(str(Path(__file__).resolve().parents[1] / "indicator/ubupods-indicator.py"))
Indicator = module["UbupodsIndicator"]
Model = module["Model"]
Gtk = module["Gtk"]


class MenuTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(Indicator.__init__.__globals__, AppIndicator=MagicMock()))
        with patch.object(Indicator, "_setup_monitor"), patch.object(Indicator, "_load_status"):
            app = self.app = Indicator()
        app.daemon_reachable = True
        app.has_airpods = app.connected = app.has_battery = True
        app.device_name = "Sam & Jo <Pro>"
        app.left.update(level=82, inEar=True)
        app.right.update(level=18)
        app.case_bat.update(level=95, charging=True)
        app.supports_adaptive = app.supports_ca = app.supports_onebud = True
        app.noise_mode = Model.NOISE_ADAPTIVE
        app.adaptive_level = 50
        app._send = MagicMock()
        app._rebuild_menu()

    def test_choices(self):
        app = self.app
        app._send.assert_not_called()
        items = app.menu.get_children()
        self.assertIn(app.device_name, items[0].get_child().get_text())
        submenus = [item.get_submenu() for item in items if item.get_submenu()]
        self.assertEqual(len(submenus), 2)
        submenus[1].get_children()[2].activate()
        app._send.assert_called_once_with("ear:off", "earDetectionBehavior", Model.EAR_DISABLED)

    def test_poll_preserves_choices(self):
        items = self.app.menu.get_children()
        self.app._rebuild_menu()
        self.assertEqual(items, self.app.menu.get_children())
        active = next(item for item in items if isinstance(item, Gtk.CheckMenuItem) and item.get_active())
        active.activate()
        self.assertTrue(active.get_active())
        self.app._send.assert_not_called()

    def test_single_bud(self):
        self.app.left = Model.default_pod()
        self.app._rebuild_menu()
        self.app.indicator.set_label.assert_called_with("R 18%", "")


if __name__ == "__main__":
    unittest.main()
