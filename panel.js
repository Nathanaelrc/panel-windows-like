import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {
    addPanelChrome,
    addStrutChrome,
    boxLayoutProps,
    cancelBeforeRedraw,
    getBoxVertical,
    getScaleFactor,
    removeActor,
    scheduleBeforeRedraw,
    setChromeStruts,
    setStockPanelStruts,
    setBoxVertical,
    setScrollChild,
    snap,
} from './compat.js';
import {ShowDesktopButton, WorkspaceIndicator} from './panelExtras.js';
import {ApplicationsMenuManager} from './applicationsMenu.js';
import {applyTheme, getDesktopSettings, releaseDesktopSettings, withAlpha} from './appearance.js';
import {StatusAreaManager} from './statusArea.js';
import {TaskbarManager} from './taskbar.js';

export class PanelManager {
    constructor(settings) {
        this._settings = settings;
    }

    enable() {
        this._signals = [];
        this._timeouts = new Set();
        this._hidden = false;
        this._solid = false;
        this._checkId = 0;
        this._secondaryPanels = [];
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._stockPanelVisible = Main.panel.visible;

        this._panel = new St.BoxLayout({
            name: 'zorin-style-panel',
            style_class: 'zorin-style-panel',
            reactive: true,
            track_hover: true,
        });
        this._launcher = new St.Button({
            style_class: 'zorin-show-apps',
            can_focus: true,
            accessible_name: _('Show Applications'),
            child: new St.Icon({
                icon_name: 'view-app-grid-symbolic',
                icon_size: 26,
            }),
        });
        this._applicationsMenu = new ApplicationsMenuManager(
            this._panel, this._settings);
        this._launcher.connect('clicked', () => this._applicationsMenu.toggle());
        this._panel.add_child(this._launcher);
        this._separator = new St.Widget({
            style_class: 'zorin-panel-separator',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._panel.add_child(this._separator);

        this._taskLeading = new St.Widget({x_expand: true, visible: false});
        this._panel.add_child(this._taskLeading);
        this._taskContainer = new St.BoxLayout({
            style_class: 'zorin-task-container',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        this._taskViewport = new St.ScrollView({
            style_class: 'zorin-task-viewport',
            hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        setScrollChild(this._taskViewport, this._taskContainer);
        this._panel.add_child(this._taskViewport);
        this._taskTrailing = new St.Widget({x_expand: true, visible: false});
        this._panel.add_child(this._taskTrailing);
        this._workspaceIndicator = this._safe('workspace indicator', () =>
            new WorkspaceIndicator(this._panel, this._settings));

        this._statusContainer = new St.BoxLayout({
            style_class: 'zorin-status-container',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
        });
        this._panel.add_child(this._statusContainer);
        this._showDesktop = this._safe('show desktop button', () =>
            new ShowDesktopButton(this._panel, this._settings));
        this._updateAppearance();

        this._taskbar = new TaskbarManager(
            this._taskContainer, this._panel, this._settings);
        this._statusArea = new StatusAreaManager(
            this._statusContainer, this._panel, this._settings);
        this._updateSpacing();

        this._strut = new St.Widget({name: 'zorin-style-panel-strut', reactive: false});
        addStrutChrome(this._strut);
        addPanelChrome(this._panel, false);
        this._updateGeometry();
        this._safe('taskbar', () => this._taskbar.enable());
        this._safe('status area', () => this._statusArea.enable());

        this._connect(Main.layoutManager, 'monitors-changed',
            () => {
                this._updateGeometry();
                this._syncSecondaryPanels();
            });
        this._connect(this._themeContext, 'notify::scale-factor',
            () => {
                this._updateGeometry();
                this._syncSecondaryPanels();
            });
        this._connect(this._themeContext, 'changed',
            () => this._updateAppearance());
        this._connect(St.Settings.get(), 'notify::color-scheme',
            () => {
                this._updateAppearance();
                this._statusArea?.updateTheme();
            });
        for (const key of ['panel-height', 'panel-floating', 'panel-margin', 'panel-radius']) {
            this._connect(this._settings, `changed::${key}`, () => {
                this._updateGeometry();
                this._updateAppearance();
                if (key === 'panel-height')
                    this._syncSecondaryPanels();
                this._updateLauncherIcon();
            });
        }
        this._connect(this._settings, 'changed::center-taskbar',
            () => this._updateSpacing());
        this._connect(this._settings, 'changed::center-launcher',
            () => this._updateSpacing());
        this._connect(this._settings, 'changed::panel-position', () => {
            this._applicationsMenu.close();
            this._setHidden(false);
            this._panel.remove_all_transitions();
            this._panel.translation_x = 0;
            this._panel.translation_y = 0;
            this._updateSpacing();
            this._updateLauncherIcon();
            this._updateGeometry();
            this._statusArea?.updatePosition();
            this._syncSecondaryPanels();
            this._queueWindowCheck();
        });
        this._connect(this._settings, 'changed::show-secondary-monitors',
            () => this._syncSecondaryPanels());
        this._connect(this._settings, 'changed::panel-autohide',
            () => this._configureAutohide());
        this._connect(this._settings, 'changed::dynamic-transparency',
            () => this._queueWindowCheck());
        const desktopSettings = getDesktopSettings();
        if (desktopSettings.settings_schema.has_key('accent-color'))
            this._connect(desktopSettings, 'changed::accent-color',
                () => this._updateAppearance());
        this._connect(this._settings, 'changed::use-system-accent',
            () => this._updateAppearance());
        for (const [object, signal] of [
            [global.display, 'restacked'],
            [global.display, 'notify::focus-window'],
            [global.display, 'window-entered-monitor'],
            [global.display, 'grab-op-end'],
            [global.window_manager, 'minimize'],
            [global.window_manager, 'unminimize'],
            [global.window_manager, 'map'],
            [global.window_manager, 'destroy'],
            [global.window_manager, 'size-changed'],
        ])
            this._connect(object, signal, () => this._queueWindowCheck());
        this._connect(this._panel, 'notify::hover', () => this._queueWindowCheck());
        this._connect(this._statusContainer, 'notify::allocation',
            () => this._queueCenterAdjustment());
        this._connect(this._taskContainer, 'notify::allocation',
            () => this._queueCenterAdjustment());
        this._connect(this._taskTrailing, 'notify::allocation',
            () => this._queueCenterAdjustment());
        this._connect(this._taskViewport, 'notify::allocation',
            () => this._queueCenterAdjustment());
        this._connect(this._panel, 'notify::allocation',
            () => this._queueCenterAdjustment());
        for (const key of [
            'panel-horizontal-padding',
            'panel-spacing',
            'task-spacing',
            'task-horizontal-padding',
            'status-spacing',
        ]) {
            this._connect(this._settings, `changed::${key}`,
                () => this._updateSpacing());
        }
        for (const key of [
            'appearance-mode',
            'panel-background-color',
            'panel-text-color',
            'panel-border-color',
            'panel-accent-color',
        ]) {
            this._connect(this._settings, `changed::${key}`,
                () => this._updateAppearance());
        }
        this._connect(this._settings, 'changed::app-menu-icon',
            () => this._updateLauncherIcon());
        this._connect(this._settings, 'changed::app-menu-icon-style',
            () => this._updateLauncherIcon());
        this._connect(this._settings, 'changed::launcher-icon-size',
            () => this._updateLauncherIcon());
        this._applicationsMenu.prepare();
        this._updateLauncherIcon();
        this._safe('menu shortcut', () => Main.wm.addKeybinding(
            'menu-shortcut', this._settings,
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._applicationsMenu.toggle()));
        this._shortcutAdded = true;

        this._stockPanelStrutsChanged = true;
        setStockPanelStruts(false);
        Main.panel.hide();
        this._configureAutohide();
        this._queueWindowCheck();
        this._syncSecondaryPanels();
    }

    disable() {
        if (this._shortcutAdded) {
            Main.wm.removeKeybinding('menu-shortcut');
            this._shortcutAdded = false;
        }
        for (const [object, id] of this._signals ?? [])
            object.disconnect(id);
        this._signals = [];
        for (const id of this._timeouts ?? [])
            GLib.source_remove(id);
        this._timeouts?.clear();
        if (this._centerAdjustId)
            cancelBeforeRedraw(this._centerAdjustId);
        this._centerAdjustId = 0;
        this._destroySecondaryPanels();
        this._workspaceIndicator?.destroy();
        this._showDesktop?.destroy();
        this._workspaceIndicator = null;
        this._showDesktop = null;
        this._applicationsMenu?.destroy();
        this._statusArea?.disable();
        this._taskbar?.disable();

        if (this._panel) {
            removeActor(this._panel);
            this._panel = null;
        }
        if (this._strut) {
            removeActor(this._strut);
            this._strut = null;
        }

        if (this._stockPanelStrutsChanged) {
            setStockPanelStruts(true);
            this._stockPanelStrutsChanged = false;
        }

        // The extension must never leave the Shell's own panel hidden when
        // reloaded, even if enable ran while another state transition was active.
        Main.panel.show();
        this._stockPanelVisible = undefined;

        this._statusArea = null;
        this._applicationsMenu = null;
        this._taskbar = null;
        this._themeContext = null;
        releaseDesktopSettings();
    }

    // One broken optional feature must not take the whole panel down.
    _safe(name, callback) {
        try {
            return callback();
        } catch (error) {
            logError(error, `Zorin Style Panel: ${name} failed`);
            return null;
        }
    }

    _timeout(delay, callback) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._timeouts.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
        return id;
    }

    _syncSecondaryPanels() {
        this._destroySecondaryPanels();
        if (!this._settings.get_boolean('show-secondary-monitors'))
            return;

        const primary = Main.layoutManager.primaryMonitor;
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        for (const monitor of Main.layoutManager.monitors) {
            if (monitor.index === primary?.index)
                continue;
            const panel = new St.BoxLayout({
                name: `zorin-style-panel-monitor-${monitor.index}`,
                style_class: `zorin-style-panel zorin-secondary-panel${vertical
                    ? ' zorin-panel-vertical' : ''}`,
                reactive: true,
                ...boxLayoutProps(vertical),
            });
            applyTheme(panel, this._settings);
            const taskbar = new TaskbarManager(
                panel, panel, this._settings, monitor.index);
            const rect = this._panelRect(monitor, false);
            panel.set_position(rect.x, rect.y);
            panel.set_size(rect.width, rect.height);
            addPanelChrome(panel);
            taskbar.enable();
            this._secondaryPanels.push({panel, taskbar, monitor});
        }
    }

    _destroySecondaryPanels() {
        for (const entry of this._secondaryPanels ?? []) {
            entry.taskbar.disable();
            removeActor(entry.panel);
        }
        this._secondaryPanels = [];
    }

    _queueWindowCheck() {
        if (this._checkId || !this._panel)
            return;
        this._checkId = this._timeout(90, () => {
            this._checkId = 0;
            this._checkWindows();
        });
    }

    _configureAutohide() {
        if (!this._panel)
            return;
        const autohide = this._settings.get_boolean('panel-autohide');
        setChromeStruts(this._strut, !autohide);
        this._queueWindowCheck();
    }

    _checkWindows() {
        if (!this._panel)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        const windows = global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => window &&
                window.get_window_type() === Meta.WindowType.NORMAL &&
                !window.minimized &&
                window.get_monitor() === monitor?.index);

        const solid = windows.some(window =>
            window.get_maximized() === Meta.MaximizeFlags.BOTH ||
            window.is_fullscreen());
        if (solid !== this._solid) {
            this._solid = solid;
            this._updateAppearance();
        }

        let hide = false;
        if (this._settings.get_boolean('panel-autohide') && monitor) {
            const [px, py] = this._panel.get_position();
            const [pw, ph] = this._panel.get_size();
            const overlaps = windows.some(window => {
                const rect = window.get_frame_rect();
                return rect.x < px + pw && rect.x + rect.width > px &&
                    rect.y < py + ph && rect.y + rect.height > py;
            });
            const busy = this._panel.hover ||
                this._applicationsMenu?._isOpen ||
                this._statusArea?.hasOpenMenu();
            hide = overlaps && !busy;
        }
        this._setHidden(hide);
    }

    _setHidden(hidden) {
        const [x, y] = hidden ? this._hiddenOffset() : [0, 0];
        if (hidden === this._hidden &&
            this._panel.translation_x === x && this._panel.translation_y === y)
            return;
        this._hidden = hidden;
        this._panel.ease({
            translation_x: x,
            translation_y: y,
            duration: 180,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _hiddenOffset() {
        const monitor = Main.layoutManager.primaryMonitor;
        const peek = 2 * getScaleFactor();
        switch (this._settings.get_string('panel-position')) {
        case 'top': return [0, snap(monitor.y - this._panel.y - this._panel.height + peek)];
        case 'left': return [snap(monitor.x - this._panel.x - this._panel.width + peek), 0];
        case 'right': return [snap(monitor.x + monitor.width - this._panel.x - peek), 0];
        default: return [0, snap(monitor.y + monitor.height - this._panel.y - peek)];
        }
    }

    _connect(object, signal, callback) {
        this._signals.push([object, object.connect(signal, callback)]);
    }

    _updateGeometry() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor || !this._panel) {
            this._panel?.set_size(0, 0);
            this._strut?.set_size(0, 0);
            return;
        }

        const rect = this._panelRect(monitor, this._settings.get_boolean('panel-floating'));
        const strut = this._panelRect(monitor, false, rect.margin);
        this._panel.set_position(rect.x, rect.y);
        this._panel.set_size(rect.width, rect.height);
        this._strut.set_position(strut.x, strut.y);
        this._strut.set_size(strut.width, strut.height);
        if (this._hidden) {
            const [x, y] = this._hiddenOffset();
            this._panel.translation_x = x;
            this._panel.translation_y = y;
        }
    }

    _panelRect(monitor, floating, strutMargin = 0) {
        const scale = getScaleFactor();
        const margin = floating ? snap(this._settings.get_int('panel-margin') * scale) : 0;
        const position = this._settings.get_string('panel-position');
        const vertical = position === 'left' || position === 'right';
        const thickness = snap(this._settings.get_int('panel-height') * scale);
        const reserved = thickness + strutMargin;
        if (vertical) {
            return {
                x: snap(position === 'left' ? monitor.x + margin :
                    monitor.x + monitor.width - thickness - margin - strutMargin),
                y: snap(monitor.y + margin),
                width: reserved,
                height: snap(monitor.height - 2 * margin),
                margin,
            };
        }
        return {
            x: snap(monitor.x + margin),
            y: snap(position === 'top' ? monitor.y + margin :
                monitor.y + monitor.height - thickness - margin - strutMargin),
            width: snap(monitor.width - 2 * margin),
            height: reserved,
            margin,
        };
    }

    _updateSpacing() {
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        const taskPadding = vertical ? 0 : this._settings.get_int('task-horizontal-padding');
        this._updateAppearance();
        this._launcher.style =
            `padding-left: ${taskPadding}px; ` +
            `padding-right: ${taskPadding}px;`;
        this._taskContainer.style =
            `spacing: ${this._settings.get_int('task-spacing')}px;`;
        const centered = this._settings.get_boolean('center-taskbar');
        setBoxVertical(this._panel, vertical);
        setBoxVertical(this._taskContainer, vertical);
        setBoxVertical(this._statusContainer, vertical);
        if (vertical)
            this._panel.add_style_class_name('zorin-panel-vertical');
        else
            this._panel.remove_style_class_name('zorin-panel-vertical');
        const centerLauncher = centered &&
            this._settings.get_boolean('center-launcher');
        this._panel.set_child_at_index(this._taskLeading, centerLauncher ? 0 : 2);
        this._panel.set_child_at_index(this._launcher, centerLauncher ? 1 : 0);
        this._panel.set_child_at_index(this._separator, centerLauncher ? 2 : 1);
        this._separator.visible = !centerLauncher;
        this._taskContainer.x_expand = vertical;
        this._taskContainer.y_expand = false;
        this._taskViewport.x_expand = !vertical && !centered;
        this._taskViewport.y_expand = vertical && !centered;
        this._taskViewport.x_align = Clutter.ActorAlign.FILL;
        this._taskViewport.y_align = vertical
            ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER;
        this._taskViewport.hscrollbar_policy = vertical
            ? St.PolicyType.NEVER : St.PolicyType.EXTERNAL;
        this._taskViewport.vscrollbar_policy = vertical
            ? St.PolicyType.EXTERNAL : St.PolicyType.NEVER;
        this._taskContainer.x_align = vertical
            ? Clutter.ActorAlign.CENTER
            : Clutter.ActorAlign.START;
        this._taskLeading.x_expand = !vertical;
        this._taskLeading.y_expand = vertical;
        this._taskTrailing.x_expand = !vertical;
        this._taskTrailing.y_expand = vertical;
        this._statusContainer.y_expand = !vertical;
        this._statusContainer.x_align = vertical
            ? Clutter.ActorAlign.CENTER
            : Clutter.ActorAlign.END;
        this._taskLeading.visible = centered;
        this._taskTrailing.visible = centered;
        this._taskContainer.translation_x = 0;
        this._statusContainer.style =
            `spacing: ${this._settings.get_int('status-spacing')}px;`;
        this._queueCenterAdjustment();
    }

    _queueCenterAdjustment() {
        if (this._centerAdjustId || !this._panel)
            return;
        this._centerAdjustId = scheduleBeforeRedraw(() => {
            this._centerAdjustId = 0;
            this._adjustCenter();
            return GLib.SOURCE_REMOVE;
        });
    }

    _adjustCenter() {
        const centered = this._settings.get_boolean('center-taskbar');
        const vertical = getBoxVertical(this._panel);
        const centerLauncher = centered && !vertical &&
            this._settings.get_boolean('center-launcher');
        const siblings = this._panel.get_children();
        const spacing = this._settings.get_int('panel-spacing') * getScaleFactor();
        const otherSize = siblings.filter(actor =>
            actor.visible && ![this._taskViewport, this._taskLeading,
                this._taskTrailing].includes(actor))
            .reduce((sum, actor) => sum + (vertical ? actor.height : actor.width) + spacing, 0);
        const node = this._panel.get_theme_node();
        const padding = vertical
            ? node.get_vertical_padding() : node.get_horizontal_padding();
        const available = Math.max(1, (vertical ? this._panel.height : this._panel.width) -
            otherSize - padding);
        const limit = Math.floor(available / getScaleFactor());
        const viewportStyle = `${vertical ? 'max-height' : 'max-width'}: ${limit}px;`;
        if (this._taskViewport.style !== viewportStyle) {
            this._taskViewport.style = viewportStyle;
            this._queueCenterAdjustment();
            return;
        }
        let offset = 0;
        if (centered && !vertical) {
            const start = centerLauncher ? this._launcher.x : this._taskViewport.x;
            const end = this._taskViewport.x + this._taskViewport.width;
            const minOffset = this._taskLeading.x - start;
            const next = siblings.slice(siblings.indexOf(this._taskTrailing) + 1)
                .find(actor => actor.visible);
            const maxOffset = (next?.x ?? this._panel.width) - spacing - end;
            const desired = this._panel.width / 2 - (start + end) / 2;
            offset = Math.round(Math.max(minOffset, Math.min(maxOffset, desired)));
        }
        this._launcher.translation_x = centerLauncher ? offset : 0;
        this._taskViewport.translation_x = offset;
    }

    _updateAppearance() {
        if (!this._panel)
            return;
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        const padding = vertical ? 2 : this._settings.get_int('panel-horizontal-padding');
        const extraStyle =
            `padding-left: ${padding}px; ` +
            `padding-right: ${padding}px; ` +
            `spacing: ${this._settings.get_int('panel-spacing')}px;`;
        const floating = this._settings.get_boolean('panel-floating');
        const radius = this._settings.get_int('panel-radius');
        const floatingStyle = floating
            ? ` border-radius: ${radius}px;`
            : '';
        const palette = applyTheme(
            this._panel, this._settings, extraStyle + floatingStyle);
        if (this._settings.get_boolean('dynamic-transparency') && !this._solid) {
            this._panel.style +=
                ` background-color: ${withAlpha(palette.background, 0.62)};`;
        }
        if (floating)
            this._panel.add_style_class_name('zorin-floating');
        else
            this._panel.remove_style_class_name('zorin-floating');
        for (const entry of this._secondaryPanels ?? []) {
            applyTheme(entry.panel, this._settings);
        }
        this._applicationsMenu?.updateTheme();
        this._statusArea?.updateTheme();
    }

    _updateLauncherIcon() {
        const icon = this._launcher?.get_child();
        if (!icon)
            return;
        const configured = this._settings.get_string('app-menu-icon');
        icon.icon_size = this._settings.get_int('launcher-icon-size');
        if (['left', 'right'].includes(this._settings.get_string('panel-position')))
            icon.icon_size = Math.min(icon.icon_size,
                this._settings.get_int('panel-height') - 12);
        if (this._settings.get_string('app-menu-icon-style') === 'symbolic') {
            icon.icon_name = configured.endsWith('-symbolic')
                ? configured
                : `${configured}-symbolic`;
        } else {
            icon.icon_name = configured.endsWith('-symbolic')
                ? configured.slice(0, -9)
                : configured;
        }
    }
}
