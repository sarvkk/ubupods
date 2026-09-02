import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class UbupodsPrefs extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    const page = new Adw.PreferencesPage();
    const group = new Adw.PreferencesGroup({title: 'Ubupods'});
    const row = new Adw.ActionRow({title: 'AirPods for Ubuntu', subtitle: 'Watches ~/.local/state/librepods/status.json, calls librepods-ctl. No polling.'});
    group.add(row);
    const row2 = new Adw.ActionRow({title: 'Daemon', subtitle: 'systemctl --user status librepods.service  ·  journalctl --user -u librepods.service -f'});
    group.add(row2);
    const row3 = new Adw.ActionRow({title: 'Indicator', subtitle: 'Right-click the top bar icon to cycle listening mode. Menu shows battery + controls.'});
    group.add(row3);
    page.add(group);
    window.add(page);
  }
}
