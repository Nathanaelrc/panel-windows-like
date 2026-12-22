import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';
import {
    AUTO_ICON, DISTRIBUTIONS, getLauncherIcon, isDistributionAvailable,
} from './launcherIcons.js';
import {applyStylePreset, STYLE_PRESETS} from './stylePresets.js';

import {
    ExtensionPreferences,
    gettext as _,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class ZorinStylePanelPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: _('Panel'),
            icon_name: 'preferences-desktop-symbolic',
        });
        const theme = new Adw.PreferencesGroup({
            title: _('Colors and icons'),
            description: _('System mode follows GNOME. Papirus and other icon themes work automatically through system icon names.'),
        });
        const panel = new Adw.PreferencesGroup({title: _('Taskbar')});
        const menu = new Adw.PreferencesGroup({
            title: _('Applications menu'),
            description: _('Every dimension uses logical pixels and respects display scaling.'),
        });
        const behavior = new Adw.PreferencesGroup({title: _('Behavior')});
        const advanced = new Adw.PreferencesGroup({title: _('Profiles and advanced features')});
        const favorites = new Adw.PreferencesGroup({
            title: _('Favorite applications'),
            description: _('These favorites are shared with the GNOME Dash.'),
        });

        theme.add(this._comboRow(
            settings, 'appearance-mode', _('Appearance'),
            ['system', 'light', 'dark', 'custom'],
            [_('Follow system'), _('Light'), _('Dark'), _('Custom colors')]));
        theme.add(this._stringRow(
            settings, 'panel-background-color', _('Background color'),
            _('Used in custom mode. Accepts hex, rgb(), rgba(), hsl(), or CSS color names.')));
        theme.add(this._stringRow(
            settings, 'panel-text-color', _('Text and icon color'),
            _('Used for the panel and applications menu in custom mode.')));
        theme.add(this._stringRow(
            settings, 'panel-border-color', _('Border color'),
            _('Used in custom mode.')));
        theme.add(this._stringRow(
            settings, 'panel-accent-color', _('Accent color'),
            _('Used for application indicators and the menu when the system accent is disabled or unavailable.')));
        theme.add(this._iconRow(
            settings, 'app-menu-icon', _('Applications menu icon'),
            _('“auto” uses your distribution logo. Any icon name from the system theme or a file path also works.')));
        theme.add(this._iconPresetRow(settings));
        theme.add(this._comboRow(
            settings, 'app-menu-icon-style', _('Icon type'),
            ['system', 'symbolic'],
            [_('Full-color icon'), _('Symbolic icon')]));
        const desktopSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        theme.add(this._iconThemeRow(
            desktopSettings, 'icon-theme', _('System icon theme'),
            _('Changes which application icons GNOME Shell resolves for this menu.')));
        theme.add(this._presetRow(settings));
        theme.add(this._switchRow(
            settings, 'use-system-accent', _('Use GNOME accent color'),
            _('Use the system accent for the panel and menu on GNOME 47 and newer.')));

        panel.add(this._integerRow(
            settings, 'panel-height', _('Panel height'), 40, 72));
        panel.add(this._fontFamilyRow(settings, 'panel-font-family'));
        panel.add(this._previewRow(settings, 'panel'));
        panel.add(this._integerRow(
            settings, 'panel-font-size', _('Font size'), 8, 24));
        panel.add(this._comboRow(
            settings, 'panel-font-weight', _('Font weight'),
            ['300', '400', '500', '600', '700', '800', '900', 'normal', 'bold'],
            [_('Light'), _('Normal'), _('Medium'), _('Semibold'), _('Bold'),
                _('Extra bold'), _('Black'), _('Normal (named)'), _('Bold (named)')]));
        panel.add(this._comboRow(
            settings, 'panel-position', _('Panel position'),
            ['bottom', 'top', 'left', 'right'],
            [_('Bottom'), _('Top'), _('Left'), _('Right')]));
        panel.add(this._integerRow(
            settings, 'icon-size', _('Application icon size'), 20, 48));
        panel.add(this._integerRow(
            settings, 'launcher-icon-size', _('Menu launcher icon size'), 16, 48));
        panel.add(this._integerRow(
            settings, 'panel-horizontal-padding', _('Panel side padding'), 0, 32));
        panel.add(this._integerRow(
            settings, 'panel-spacing', _('Section spacing'), 0, 20));
        panel.add(this._integerRow(
            settings, 'task-spacing', _('Application spacing'), 0, 24));
        panel.add(this._integerRow(
            settings, 'task-horizontal-padding', _('Application padding'), 0, 20));
        panel.add(this._integerRow(
            settings, 'status-spacing', _('Status icon spacing'), 0, 24));
        panel.add(this._switchRow(
            settings, 'center-taskbar', _('Center taskbar'),
            _('Center application icons in the available panel space.')));
        panel.add(this._switchRow(
            settings, 'center-launcher', _('Center applications menu button'),
            _('Place the menu button next to the centered application icons.')));
        panel.add(this._switchRow(
            settings, 'panel-floating', _('Floating panel'),
            _('Detach the panel from the monitor edges unless a window is maximized.')));
        panel.add(this._integerRow(
            settings, 'panel-margin', _('Floating margin'), 0, 32));
        panel.add(this._integerRow(
            settings, 'panel-radius', _('Panel corner radius'), 0, 32));
        panel.add(this._switchRow(
            settings, 'panel-autohide', _('Smart auto-hide'),
            _('Hide only when a window overlaps the panel.')));
        panel.add(this._switchRow(
            settings, 'dynamic-transparency', _('Dynamic transparency'),
            _('Use more transparency when no window is maximized.')));

        menu.add(this._integerRow(
            settings, 'menu-width', _('Menu width'), 560, 1100));
        menu.add(this._integerRow(
            settings, 'menu-height', _('Menu height'), 360, 800));
        menu.add(this._integerRow(
            settings, 'menu-radius', _('Corner radius'), 0, 28));
        menu.add(this._integerRow(
            settings, 'menu-sidebar-width', _('Sidebar width'), 140, 300));
        menu.add(this._integerRow(
            settings, 'menu-category-width', _('Category width'), 140, 320));
        menu.add(this._integerRow(
            settings, 'menu-column-spacing', _('Column spacing'), 0, 24));
        menu.add(this._integerRow(
            settings, 'menu-left-margin', _('Left margin'), 0, 100));
        menu.add(this._integerRow(
            settings, 'menu-bottom-gap', _('Gap above panel'), 0, 32));
        menu.add(this._integerRow(
            settings, 'menu-item-height', _('Application row height'), 34, 72));
        menu.add(this._integerRow(
            settings, 'menu-item-padding', _('Row side padding'), 0, 30));
        menu.add(this._integerRow(
            settings, 'menu-item-spacing', _('Icon to text spacing'), 0, 24));
        menu.add(this._integerRow(
            settings, 'menu-icon-size', _('Menu icon size'), 16, 48));
        menu.add(this._comboRow(
            settings, 'menu-application-icon-style', _('Application icon type'),
            ['system', 'symbolic'],
            [_('System theme icons'), _('Symbolic with color fallback')]));
        menu.add(this._integerRow(
            settings, 'menu-search-height', _('Search field height'), 32, 64));
        menu.add(this._fontFamilyRow(settings, 'menu-font-family'));
        menu.add(this._previewRow(settings, 'menu'));
        menu.add(this._integerRow(
            settings, 'menu-font-size', _('Font size'), 8, 24));
        menu.add(this._comboRow(
            settings, 'menu-font-weight', _('Font weight'),
            ['300', '400', '500', '600', '700', '800', '900', 'normal', 'bold'],
            [_('Light'), _('Normal'), _('Medium'), _('Semibold'), _('Bold'),
                _('Extra bold'), _('Black'), _('Normal (named)'), _('Bold (named)')]));
        menu.add(this._switchRow(
            settings, 'menu-show-frequent', _('Show frequent applications'),
            _('Add a category populated by GNOME application usage.')));
        menu.add(this._switchRow(
            settings, 'menu-quick-answers', _('Quick answers and commands'),
            _('Support = calculations, conversions, > commands, ! web searches, and www: Google searches.')));

        behavior.add(this._switchRow(
            settings, 'show-running-apps', _('Show running applications'),
            _('Include non-pinned running applications.')));
        behavior.add(this._switchRow(
            settings, 'show-window-previews', _('Show window previews'),
            _('Display live thumbnails when hovering an application.')));
        behavior.add(this._switchRow(
            settings, 'group-windows', _('Group application windows'),
            _('Combine each application into one taskbar icon.')));
        behavior.add(this._switchRow(
            settings, 'show-window-titles', _('Show window titles'),
            _('Show titles when application windows are not grouped.')));
        behavior.add(this._switchRow(
            settings, 'current-monitor-only', _('Current monitor only'),
            _('Show only windows located on the panel monitor.')));
        behavior.add(this._switchRow(
            settings, 'show-secondary-monitors', _('Taskbars on secondary monitors'),
            _('Show the full panel, with system icons and clock, on every non-primary monitor.')));
        behavior.add(this._switchRow(
            settings, 'show-badges', _('Notification badges and progress'),
            _('Use Launcher API entries and GNOME notification counts.')));
        behavior.add(this._switchRow(
            settings, 'scroll-cycle-windows', _('Cycle windows with the scroll wheel'),
            _('Scroll over an application icon to select its next window.')));
        behavior.add(this._switchRow(
            settings, 'show-desktop-button', _('Show desktop button'),
            _('Restore the same windows when pressed again.')));
        behavior.add(this._switchRow(
            settings, 'hide-dock-with-panel', _('Hide the GNOME dock'),
            _('Disable Dock and Desktop Icons extensions while this panel is enabled.')));
        behavior.add(this._switchRow(
            settings, 'hide-overview-dash', _('Hide the Activities dash'),
            _('Remove the app bar at the bottom of the Activities overview.')));
        behavior.add(this._switchRow(
            settings, 'show-workspace-indicator', _('Workspace indicator'),
            _('Click for Overview. Scroll or press Page Up or Page Down to change workspace.')));
        behavior.add(this._shortcutRow(
            settings, 'menu-shortcut', _('Applications menu shortcut'),
            _('Example: <Super>Space or <Super><Alt>A. Clear it to disable.')));
        behavior.add(this._switchRow(
            desktopSettings, 'show-battery-percentage',
            _('Show battery percentage'),
            _('Display the charge percentage beside the battery icon.')));
        this._buildProfileGroup(advanced, settings, window);
        this._buildFavoritesGroup(favorites);

        page.add(theme);
        page.add(panel);
        page.add(menu);
        page.add(behavior);
        page.add(favorites);
        page.add(advanced);
        window.add(page);
    }

    _presetRow(settings) {
        const row = new Adw.ActionRow({
            title: _('Style preset'),
            subtitle: _('Apply a coordinated starting point; every value remains editable.'),
        });
        const button = new Gtk.MenuButton({
            label: _('Choose'),
            valign: Gtk.Align.CENTER,
        });
        const popover = new Gtk.Popover();
        const list = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 4,
        });
        for (const [name, values] of Object.entries(STYLE_PRESETS)) {
            const item = new Gtk.Button({label: name});
            item.add_css_class('flat');
            item.connect('clicked', () => {
                applyStylePreset(settings, values);
                button.label = name;
                popover.popdown();
            });
            list.append(item);
        }
        popover.child = list;
        button.popover = popover;
        row.add_suffix(button);
        return row;
    }

    _buildProfileGroup(group, settings, window) {
        const exportButton = new Gtk.Button({
            label: _('Export settings'),
            valign: Gtk.Align.CENTER,
        });
        const importButton = new Gtk.Button({
            label: _('Import settings'),
            valign: Gtk.Align.CENTER,
        });
        const row = new Adw.ActionRow({
            title: _('Settings profile'),
            subtitle: _('Export all extension options as a portable JSON file.'),
        });
        const box = new Gtk.Box({spacing: 8});
        box.append(importButton);
        box.append(exportButton);
        row.add_suffix(box);
        group.add(row);

        exportButton.connect('clicked', () => {
            const dialog = new Gtk.FileChooserNative({
                title: _('Export settings'),
                action: Gtk.FileChooserAction.SAVE,
                transient_for: window,
                modal: true,
            });
            dialog.set_current_name('zorin-style-panel-profile.json');
            dialog.connect('response', (_dialog, response) => {
                if (response === Gtk.ResponseType.ACCEPT) {
                    try {
                        const file = dialog.get_file();
                        const keys = settings.settings_schema.list_keys();
                        const values = Object.fromEntries(keys.map(key =>
                            [key, settings.get_value(key).deepUnpack()]));
                        const text = JSON.stringify(
                            {format: 1, settings: values}, null, 2);
                        file.replace_contents(
                            new TextEncoder().encode(text), null, false,
                            Gio.FileCreateFlags.REPLACE_DESTINATION, null);
                    } catch (error) {
                        logError(error, 'Could not export profile');
                    }
                }
                dialog.destroy();
            });
            dialog.show();
        });
        importButton.connect('clicked', () => {
            const dialog = new Gtk.FileChooserNative({
                title: _('Import settings'),
                action: Gtk.FileChooserAction.OPEN,
                transient_for: window,
                modal: true,
            });
            dialog.connect('response', (_dialog, response) => {
                if (response === Gtk.ResponseType.ACCEPT) {
                    try {
                        const [ok, bytes] = dialog.get_file().load_contents(null);
                        if (!ok)
                            throw new Error('Cannot read profile');
                        const profile = JSON.parse(
                            new TextDecoder().decode(bytes));
                        if (profile.format !== 1 || !profile.settings ||
                            typeof profile.settings !== 'object')
                            throw new Error('Unsupported profile format');
                        for (const [key, value] of Object.entries(
                            profile.settings)) {
                            if (!settings.settings_schema.has_key(key))
                                continue;
                            const variant = settings.get_default_value(key);
                            settings.set_value(key,
                                new GLib.Variant(
                                    variant.get_type_string(), value));
                        }
                    } catch (error) {
                        logError(error, 'Could not import profile');
                    }
                }
                dialog.destroy();
            });
            dialog.show();
        });
    }

    _integerRow(settings, key, title, minimum, maximum) {
        const row = new Adw.ActionRow({title});
        const spin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                lower: minimum,
                upper: maximum,
                step_increment: 1,
            }),
            digits: 0,
            valign: Gtk.Align.CENTER,
        });
        settings.bind(key, spin, 'value', Gio.SettingsBindFlags.DEFAULT);
        row.add_suffix(spin);
        row.activatable_widget = spin;
        return row;
    }

    _switchRow(settings, key, title, subtitle) {
        const row = new Adw.ActionRow({title, subtitle});
        const toggle = new Gtk.Switch({
            valign: Gtk.Align.CENTER,
            active: settings.get_boolean(key),
        });
        settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
        row.add_suffix(toggle);
        row.activatable_widget = toggle;
        return row;
    }

    _stringRow(settings, key, title, subtitle) {
        const row = new Adw.ActionRow({title, subtitle});
        const entry = new Gtk.Entry({
            text: settings.get_string(key),
            valign: Gtk.Align.CENTER,
            width_chars: 24,
        });
        settings.bind(key, entry, 'text', Gio.SettingsBindFlags.DEFAULT);
        row.add_suffix(entry);
        row.activatable_widget = entry;
        return row;
    }

    _fontFamilyRow(settings, key) {
        const row = new Adw.ActionRow({title: _('Font family')});
        const picker = new Gtk.FontButton({
            level: Gtk.FontChooserLevel.FAMILY,
            valign: Gtk.Align.CENTER,
        });
        const update = () => {
            const font = new Pango.FontDescription();
            font.set_family(settings.get_string(key).trim() || 'Sans');
            picker.set_font_desc(font);
        };
        const id = settings.connect(`changed::${key}`, update);
        picker.connect('destroy', () => settings.disconnect(id));
        picker.connect('font-set', () => {
            const family = picker.get_font_desc()?.get_family();
            if (family)
                settings.set_string(key, family);
        });
        update();
        row.add_suffix(picker);
        row.activatable_widget = picker;
        return row;
    }

    _previewRow(settings, prefix) {
        const row = new Adw.ActionRow({title: _('Live preview')});
        const sample = new Gtk.Box({spacing: 8, valign: Gtk.Align.CENTER});
        const icon = new Gtk.Image({icon_name: 'view-app-grid-symbolic'});
        const label = new Gtk.Label({
            label: _('Applications menu'),
            max_width_chars: 18,
            ellipsize: Pango.EllipsizeMode.END,
        });
        sample.append(icon);
        sample.append(label);
        row.add_suffix(sample);
        const provider = new Gtk.CssProvider();
        sample.get_style_context().add_provider(provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        icon.get_style_context().add_provider(provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        const style = Adw.StyleManager.get_default();
        const color = (key, fallback) => {
            const rgba = new Gdk.RGBA();
            return rgba.parse(settings.get_string(key)) ? rgba.to_string() : fallback;
        };
        const update = () => {
            const mode = settings.get_string('appearance-mode');
            const dark = mode === 'dark' || (mode !== 'light' && style.dark);
            const background = dark ? '#161b23' : '#f7f8fa';
            const text = dark ? '#f7f8fa' : '#242830';
            const custom = mode === 'custom';
            const accent = settings.get_boolean('use-system-accent')
                ? style.get_accent_color_rgba?.()?.to_string() ?? '#397fc4'
                : color('panel-accent-color', '#397fc4');
            const font = new Pango.FontDescription();
            font.set_family(settings.get_string(`${prefix}-font-family`).trim() || 'Sans');
            font.set_absolute_size(settings.get_int(`${prefix}-font-size`) * Pango.SCALE);
            const weight = settings.get_string(`${prefix}-font-weight`);
            font.set_weight(weight === 'bold' ? 700 : Number(weight) || 400);
            const attributes = new Pango.AttrList();
            attributes.insert(Pango.attr_font_desc_new(font));
            label.attributes = attributes;
            icon.pixel_size = settings.get_int(prefix === 'panel' ? 'icon-size' : 'menu-icon-size');
            provider.load_from_string(`box {
                background-color: ${custom ? color('panel-background-color', background) : background};
                color: ${custom ? color('panel-text-color', text) : text};
                border: 1px solid ${custom ? color('panel-border-color', text) : 'transparent'};
                border-radius: 8px;
                padding: 4px 8px;
            } image { color: ${accent}; }`);
        };
        const settingsId = settings.connect('changed', update);
        const styleId = style.connect('notify::dark', update);
        const accentId = typeof style.get_accent_color_rgba === 'function'
            ? style.connect('notify::accent-color', update) : 0;
        sample.connect('destroy', () => {
            settings.disconnect(settingsId);
            style.disconnect(styleId);
            if (accentId)
                style.disconnect(accentId);
        });
        update();
        return row;
    }

    _shortcutRow(settings, key, title, subtitle) {
        const row = new Adw.ActionRow({
            title,
            subtitle: GLib.markup_escape_text(subtitle, -1),
        });
        const entry = new Gtk.Entry({
            text: settings.get_strv(key).join(', '),
            valign: Gtk.Align.CENTER,
            width_chars: 24,
            placeholder_text: '<Super>Space',
        });
        entry.connect('changed', () => {
            settings.set_strv(key, entry.text.split(',')
                .map(value => value.trim())
                .filter(Boolean));
        });
        row.add_suffix(entry);
        row.activatable_widget = entry;
        return row;
    }

    _iconRow(settings, key, title, subtitle) {
        const row = new Adw.ActionRow({title, subtitle});
        const preview = new Gtk.Image({pixel_size: 28});
        const entry = new Gtk.Entry({
            text: settings.get_string(key),
            valign: Gtk.Align.CENTER,
            width_chars: 22,
        });
        settings.bind(key, entry, 'text', Gio.SettingsBindFlags.DEFAULT);
        const update = () => {
            preview.gicon = getLauncherIcon(entry.text,
                settings.get_string('app-menu-icon-style') === 'symbolic');
        };
        entry.connect('notify::text', update);
        const styleId = settings.connect('changed::app-menu-icon-style', update);
        preview.connect('destroy', () => settings.disconnect(styleId));
        update();
        row.add_prefix(preview);
        row.add_suffix(entry);
        row.activatable_widget = entry;
        return row;
    }

    _iconPresetRow(settings) {
        const row = new Adw.ExpanderRow({
            title: _('Distribution icons'),
            subtitle: _('Logos installed by your distribution or icon themes. They keep their look when you change the icon theme.'),
        });
        const flow = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            homogeneous: true,
            max_children_per_line: 6,
            min_children_per_line: 3,
            row_spacing: 6,
            column_spacing: 6,
            margin_top: 8,
            margin_bottom: 8,
            margin_start: 8,
            margin_end: 8,
        });
        const presets = [
            [_('Automatic'), AUTO_ICON],
            ...DISTRIBUTIONS
                .filter(([, , names]) => isDistributionAvailable(names[names.length - 1]))
                .map(([, label, names]) => [label, names[names.length - 1]]),
            [_('System menu'), 'start-here'],
            [_('App grid'), 'view-app-grid-symbolic'],
        ];
        for (const [label, iconName] of presets) {
            const button = this._iconButton(label, iconName, 32);
            button.connect('clicked', () => this._setMenuIcon(settings, iconName));
            flow.append(button);
        }
        row.add_row(new Gtk.ListBoxRow({child: flow, activatable: false}));

        const browse = new Adw.ActionRow({
            title: _('Choose a system icon…'),
            subtitle: _('Browse every icon in the current icon theme.'),
            activatable: true,
        });
        browse.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        browse.connect('activated', () => this._openIconChooser(settings, browse.get_root()));
        row.add_row(browse);
        return row;
    }

    _iconButton(label, iconName, size) {
        const button = new Gtk.Button({tooltip_text: label, valign: Gtk.Align.CENTER});
        button.add_css_class('flat');
        const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
        content.append(new Gtk.Image({
            gicon: iconName === AUTO_ICON || !iconName.endsWith('-symbolic')
                ? getLauncherIcon(iconName) : getLauncherIcon(iconName, true),
            pixel_size: size,
            halign: Gtk.Align.CENTER,
        }));
        content.append(new Gtk.Label({
            label,
            ellipsize: Pango.EllipsizeMode.END,
            max_width_chars: 12,
        }));
        button.child = content;
        return button;
    }

    _setMenuIcon(settings, iconName) {
        settings.set_string('app-menu-icon', iconName.replace(/-symbolic$/, ''));
        settings.set_string('app-menu-icon-style',
            iconName.endsWith('-symbolic') ? 'symbolic' : 'system');
    }

    _openIconChooser(settings, parent) {
        const theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default());
        const allNames = theme.get_icon_names().sort();
        const dialog = new Adw.Window({
            title: _('System icons'),
            modal: true,
            transient_for: parent,
            default_width: 640,
            default_height: 560,
        });
        const header = new Adw.HeaderBar();
        const search = new Gtk.SearchEntry({
            placeholder_text: _('Search icons, e.g. logo, start, grid'),
            text: 'logo',
            hexpand: true,
        });
        header.title_widget = search;
        const flow = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.NONE,
            homogeneous: true,
            max_children_per_line: 8,
            valign: Gtk.Align.START,
            margin_top: 8,
            margin_bottom: 8,
            margin_start: 8,
            margin_end: 8,
        });
        const status = new Gtk.Label({margin_bottom: 8, css_classes: ['dim-label']});
        const LIMIT = 240;
        const update = () => {
            let child;
            while ((child = flow.get_first_child()))
                flow.remove(child);
            const query = search.text.trim().toLowerCase();
            const matches = allNames.filter(name => name.includes(query));
            for (const name of matches.slice(0, LIMIT)) {
                const button = new Gtk.Button({tooltip_text: name});
                button.add_css_class('flat');
                button.child = new Gtk.Image({icon_name: name, pixel_size: 32});
                button.connect('clicked', () => {
                    this._setMenuIcon(settings, name);
                    dialog.close();
                });
                flow.append(button);
            }
            status.label = matches.length > LIMIT
                ? _('Showing %d of %d icons. Refine the search.').format(LIMIT, matches.length)
                : _('%d icons').format(matches.length);
        };
        search.connect('search-changed', update);
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(header);
        box.append(new Gtk.ScrolledWindow({child: flow, vexpand: true}));
        box.append(status);
        dialog.content = box;
        update();
        dialog.present();
    }

    _comboRow(settings, key, title, values, labels) {
        const row = new Adw.ComboRow({
            title,
            model: Gtk.StringList.new(labels),
        });
        const selected = values.indexOf(settings.get_string(key));
        row.selected = selected >= 0 ? selected : 0;
        row.connect('notify::selected', () => {
            settings.set_string(key, values[row.selected]);
        });
        return row;
    }

    _iconThemeRow(settings, key, title, subtitle) {
        const themes = this._findIconThemes();
        if (!themes.length)
            return this._stringRow(settings, key, title, subtitle);
        const row = new Adw.ComboRow({
            title,
            subtitle,
            model: Gtk.StringList.new(themes),
        });
        const selected = themes.indexOf(settings.get_string(key));
        row.selected = selected >= 0 ? selected : 0;
        row.connect('notify::selected', () => {
            settings.set_string(key, themes[row.selected]);
        });
        return row;
    }

    _findIconThemes() {
        const result = new Set();
        const roots = [
            GLib.build_filenamev([GLib.get_user_data_dir(), 'icons']),
            ...GLib.get_system_data_dirs().map(path =>
                GLib.build_filenamev([path, 'icons'])),
        ];
        for (const root of roots) {
            let dir;
            try {
                dir = GLib.Dir.open(root, 0);
            } catch {
                continue;
            }
            for (let name; (name = dir.read_name()) !== null;) {
                if (GLib.file_test(
                    GLib.build_filenamev([root, name, 'index.theme']),
                    GLib.FileTest.IS_REGULAR))
                    result.add(name);
            }
            dir.close();
        }
        return [...result].sort((a, b) => a.localeCompare(b));
    }

    _buildFavoritesGroup(group) {
        const shellSettings = new Gio.Settings({schema_id: 'org.gnome.shell'});
        const appInfos = Gio.AppInfo.get_all()
            .filter(info => info.should_show() && info.get_id())
            .sort((a, b) => a.get_name().localeCompare(b.get_name()));
        const picker = new Gtk.DropDown({
            model: Gtk.StringList.new(appInfos.map(info => info.get_name())),
            valign: Gtk.Align.CENTER,
            hexpand: true,
        });
        const addButton = new Gtk.Button({
            icon_name: 'list-add-symbolic',
            tooltip_text: _('Pin selected application'),
            valign: Gtk.Align.CENTER,
        });
        const addRow = new Adw.ActionRow({
            title: _('Add application'),
            subtitle: _('The selected system application icon will be used.'),
        });
        addRow.add_suffix(picker);
        addRow.add_suffix(addButton);
        group.add(addRow);

        const favoriteRows = [];
        const refresh = () => {
            for (const row of favoriteRows)
                group.remove(row);
            favoriteRows.length = 0;

            for (const id of shellSettings.get_strv('favorite-apps')) {
                const info = appInfos.find(candidate =>
                    candidate.get_id() === id) ??
                    Gio.DesktopAppInfo.new(id);
                if (!info)
                    continue;
                const row = new Adw.ActionRow({title: info.get_name()});
                row.add_prefix(new Gtk.Image({
                    gicon: info.get_icon(),
                    pixel_size: 24,
                }));
                const moveUp = new Gtk.Button({
                    icon_name: 'go-up-symbolic',
                    tooltip_text: _('Move application up'),
                    valign: Gtk.Align.CENTER,
                });
                const moveDown = new Gtk.Button({
                    icon_name: 'go-down-symbolic',
                    tooltip_text: _('Move application down'),
                    valign: Gtk.Align.CENTER,
                });
                moveUp.add_css_class('flat');
                moveDown.add_css_class('flat');
                const moveFavorite = offset => {
                    const ids = shellSettings.get_strv('favorite-apps');
                    const from = ids.indexOf(id);
                    const to = from + offset;
                    if (from < 0 || to < 0 || to >= ids.length)
                        return;
                    [ids[from], ids[to]] = [ids[to], ids[from]];
                    shellSettings.set_strv('favorite-apps', ids);
                };
                moveUp.connect('clicked', () => moveFavorite(-1));
                moveDown.connect('clicked', () => moveFavorite(1));
                const remove = new Gtk.Button({
                    icon_name: 'list-remove-symbolic',
                    tooltip_text: _('Unpin application'),
                    valign: Gtk.Align.CENTER,
                });
                remove.add_css_class('flat');
                remove.connect('clicked', () => {
                    shellSettings.set_strv(
                        'favorite-apps',
                        shellSettings.get_strv('favorite-apps')
                            .filter(favoriteId => favoriteId !== id));
                });
                const buttons = new Gtk.Box({spacing: 2});
                buttons.append(moveUp);
                buttons.append(moveDown);
                buttons.append(remove);
                row.add_suffix(buttons);
                favoriteRows.push(row);
                group.add(row);
            }
        };

        addButton.connect('clicked', () => {
            const info = appInfos[picker.selected];
            if (!info)
                return;
            const id = info.get_id();
            const ids = shellSettings.get_strv('favorite-apps');
            if (!ids.includes(id))
                shellSettings.set_strv('favorite-apps', [...ids, id]);
        });
        shellSettings.connect('changed::favorite-apps', refresh);
        refresh();
    }
}
