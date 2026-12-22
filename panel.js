import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {
    addPanelChrome,
    addStrutChrome,
    boxLayoutProps,
    cancelBeforeRedraw,
    closeContextMenu,
    alignToPixelGrid,
    getBoxVertical,
    getMonitorScale,
    getScaleFactor,
    isContextMenuKey,
    openContextMenu,
    panelSide,
    removeActor,
    scheduleBeforeRedraw,
    setChromeStruts,
    setStockPanelStruts,
    setBoxVertical,
    setScrollChild,
    snap,
    watchPixelGrid,
} from './compat.js';
import {ShowDesktopButton} from './panelExtras.js';
import {ApplicationsMenuManager} from './applicationsMenu.js';
import {getLauncherIcon, primaryIconName} from './launcherIcons.js';
import {snapIconSize} from './pixelGrid.js';
import {
    applyTheme,
    getDesktopSettings,
    getFontStyle,
    releaseDesktopSettings,
    withAlpha,
} from './appearance.js';
import {StatusAreaManager} from './statusArea.js';
import {TaskbarManager} from './taskbar.js';

const PanelBoxLayout = GObject.registerClass(class PanelBoxLayout extends St.BoxLayout {
    vfunc_allocate(box) {
        super.vfunc_allocate(box);
        // Center against the final child allocations, not a pending relayout.
        this.onAllocated?.();
    }
});

export class PanelManager {
    constructor(settings, openPreferences) {
        this._settings = settings;
        this._openPreferences = openPreferences;
    }

    enable() {
        this._signals = [];
        this._timeouts = new Set();
        this._hidden = false;
        this._solid = false;
        this._edge = false;
        this._checkId = 0;
        this._windowSignals = new Map();
        this._secondaryPanels = [];
        this._dockExtensionsHidden = [];
        this._sleepSubscription = 0;
        this._resumeTimeouts = new Set();
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._stockPanelVisible = Main.panel.visible;

        this._panel = new PanelBoxLayout({
            name: 'zorin-style-panel',
            style_class: 'zorin-style-panel',
            reactive: true,
            track_hover: true,
        });
        this._launcher = this._createLauncher(this._panel);
        this._applicationsMenu = new ApplicationsMenuManager(
            this._panel, this._settings);
        this._launcher.connect('clicked', () => this._applicationsMenu.toggle(this._panel));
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
        this._panel.onAllocated = () => this._adjustCenter();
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
                this._updateAppearance();
                this._updateLauncherIcon();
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
        this._connect(this._settings, 'changed::hide-dock-with-panel',
            () => this._settings.get_boolean('hide-dock-with-panel')
                ? this._suppressDockExtensions()
                : this._restoreDockExtensions());
        this._connect(this._settings, 'changed::hide-overview-dash',
            () => this._syncOverviewDash());
        this._connect(this._settings, 'changed::panel-autohide',
            () => this._configureAutohide());
        this._connect(this._settings, 'changed::dynamic-transparency',
            () => this._queueWindowCheck());
        const desktopSettings = getDesktopSettings();
        for (const key of ['color-scheme', 'gtk-theme']) {
            if (desktopSettings.settings_schema.has_key(key))
                this._connect(desktopSettings, `changed::${key}`,
                    () => this._updateAppearance());
        }
        if (desktopSettings.settings_schema.has_key('accent-color'))
            this._connect(desktopSettings, 'changed::accent-color',
                () => this._updateAppearance());
        this._connect(this._settings, 'changed::use-system-accent',
            () => this._updateAppearance());
        for (const [object, signal] of [
            [global.display, 'restacked'],
            [global.display, 'window-created'],
            [global.display, 'notify::focus-window'],
            [global.display, 'window-entered-monitor'],
            [global.display, 'window-left-monitor'],
            [global.display, 'grab-op-end'],
            [global.workspace_manager, 'active-workspace-changed'],
            [global.window_manager, 'minimize'],
            [global.window_manager, 'unminimize'],
            [global.window_manager, 'map'],
            [global.window_manager, 'destroy'],
            [global.window_manager, 'size-changed'],
        ])
            this._connect(object, signal, () => this._queueWindowCheck());
        this._connect(this._panel, 'notify::hover', () => this._queueWindowCheck());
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
            'show-desktop-button',
            'panel-border-color',
            'panel-accent-color',
            'panel-font-family',
            'panel-font-size',
            'panel-font-weight',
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
            () => this._applicationsMenu.toggle(this._panel)));
        this._shortcutAdded = true;

        this._stockPanelStrutsChanged = true;
        setStockPanelStruts(false);
        Main.panel.hide();
        this._suppressDockExtensions();
        this._syncOverviewDash();
        this._configureAutohide();
        this._queueWindowCheck();
        this._syncSecondaryPanels();
        this._watchSystemSleep();
    }

    disable() {
        this._destroyPanelMenu();
        this._unwatchSystemSleep();
        for (const id of this._resumeTimeouts ?? [])
            GLib.source_remove(id);
        this._resumeTimeouts?.clear();
        if (this._panel)
            this._panel.onAllocated = null;
        if (this._shortcutAdded) {
            Main.wm.removeKeybinding('menu-shortcut');
            this._shortcutAdded = false;
        }
        for (const [object, id] of this._signals ?? [])
            object.disconnect(id);
        this._signals = [];
        for (const [window, ids] of this._windowSignals ?? []) {
            for (const id of ids)
                window.disconnect(id);
        }
        this._windowSignals?.clear();
        for (const id of this._timeouts ?? [])
            GLib.source_remove(id);
        this._timeouts?.clear();
        if (this._centerAdjustId)
            cancelBeforeRedraw(this._centerAdjustId);
        this._centerAdjustId = 0;
        this._destroySecondaryPanels();
        this._showDesktop?.destroy();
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

        this._restoreDockExtensions();
        this._restoreOverviewDash();

        // Restore the stock panel exactly to the state it had before enable.
        // This avoids making the stock panel visible when another mode or
        // extension intentionally kept it hidden.
        if (this._stockPanelVisible)
            Main.panel.show();
        else
            Main.panel.hide();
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

    _watchSystemSleep() {
        if (this._sleepSubscription)
            return;
        try {
            this._sleepSubscription = Gio.DBus.system.signal_subscribe(
                'org.freedesktop.login1',
                'org.freedesktop.login1.Manager',
                'PrepareForSleep',
                '/org/freedesktop/login1',
                null,
                Gio.DBusSignalFlags.NONE,
                (_connection, _sender, _object, _interfaceName, _signal, parameters) => {
                    const preparing = parameters.deepUnpack()[0];
                    if (preparing) {
                        this._applicationsMenu?.close();
                        this._destroyPanelMenu();
                        for (const id of this._resumeTimeouts)
                            GLib.source_remove(id);
                        this._resumeTimeouts.clear();
                    } else {
                        this._recoverAfterResume();
                    }
                });
        } catch (error) {
            logError(error, 'Zorin Style Panel: sleep recovery subscription failed');
            this._sleepSubscription = 0;
        }
    }

    _unwatchSystemSleep() {
        if (!this._sleepSubscription)
            return;
        Gio.DBus.system.signal_unsubscribe(this._sleepSubscription);
        this._sleepSubscription = 0;
    }

    _recoverAfterResume() {
        if (!this._panel)
            return;
        for (const id of this._resumeTimeouts)
            GLib.source_remove(id);
        this._resumeTimeouts.clear();
        for (const delay of [50, 250, 750, 1500]) {
            const id = this._timeout(delay, () => {
                this._resumeTimeouts.delete(id);
                if (!this._panel)
                    return;
                if (this._panel.get_parent() !== Main.layoutManager.uiGroup)
                    addPanelChrome(this._panel, false);
                if (this._strut?.get_parent() !== Main.layoutManager.uiGroup)
                    addStrutChrome(this._strut);
                this._panel.opacity = 255;
                this._panel.reactive = true;
                this._panel.show();
                setStockPanelStruts(false);
                Main.panel.hide();
                if (this._settings.get_boolean('hide-dock-with-panel'))
                    this._suppressDockExtensions();
                this._updateGeometry();
                this._updateAppearance();
                this._updateSpacing();
                this._syncSecondaryPanels();
                this._statusArea?.updatePosition();
                this._statusArea?.updateTheme();
                this._statusArea?._queueStatusSync();
                this._taskbar?.setAvailableSize(
                    this._taskViewport?.width ?? this._panel.width);
                this._taskbar?._queueRefresh();
                this._queueWindowCheck();
                this._panel.queue_relayout();
            });
            this._resumeTimeouts.add(id);
        }
    }

    _isDockExtension(uuid) {
        const name = uuid.toLocaleLowerCase();
        return name.includes('ding') ||
            name.includes('dock') ||
            name.includes('desktop-icons');
    }

    _suppressDockExtensions() {
        if (!this._settings?.get_boolean('hide-dock-with-panel'))
            return;
        const enabled = global.settings.get_strv('enabled-extensions');
        const dock = enabled.filter(uuid => this._isDockExtension(uuid));
        if (dock.length === 0)
            return;
        this._dockExtensionsHidden = [...new Set([
            ...this._dockExtensionsHidden,
            ...dock,
        ])];
        const remaining = enabled.filter(uuid => !dock.includes(uuid));
        global.settings.set_strv('enabled-extensions', remaining);
        for (const uuid of dock)
            Main.extensionManager.disableExtension?.(uuid);
    }

    _restoreDockExtensions() {
        if (this._dockExtensionsHidden.length === 0)
            return;
        const enabled = global.settings.get_strv('enabled-extensions');
        const restored = [...new Set([
            ...enabled,
            ...this._dockExtensionsHidden,
        ])];
        global.settings.set_strv('enabled-extensions', restored);
        for (const uuid of this._dockExtensionsHidden)
            Main.extensionManager.enableExtension?.(uuid);
        this._dockExtensionsHidden = [];
    }

    _syncOverviewDash() {
        const dash = Main.overview.dash;
        if (!dash)
            return;
        if (!this._settings.get_boolean('hide-overview-dash')) {
            this._restoreOverviewDash();
            return;
        }
        if (!this._overviewDashState) {
            this._overviewDashState = {
                visible: dash.visible,
                height: dash.height_set ? dash.height : -1,
            };
        }
        // The overview layout reserves the dash's preferred height even when hidden.
        dash.hide();
        dash.height = 0;
    }

    _restoreOverviewDash() {
        const state = this._overviewDashState;
        const dash = Main.overview.dash;
        this._overviewDashState = null;
        if (!state || !dash)
            return;
        dash.height = state.height;
        dash.visible = state.visible;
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

    _createLauncher(panel) {
        const icon = new St.Icon({
            icon_name: 'view-app-grid-symbolic',
            icon_size: 26,
            x_align: Clutter.ActorAlign.CENTER,
        });
        const column = new St.BoxLayout({
            ...boxLayoutProps(true),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        column.add_child(icon);
        column.add_child(new St.Widget({style_class: 'zorin-task-indicators'}));
        const button = new St.Button({
            style_class: 'zorin-show-apps',
            can_focus: true,
            accessible_name: _('Show Applications'),
            child: column,
        });
        button._zorinIcon = icon;
        watchPixelGrid(icon, button);
        button.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_SECONDARY)
                return Clutter.EVENT_PROPAGATE;
            this._openPanelMenu(button, panel, event);
            return Clutter.EVENT_STOP;
        });
        button.connect('key-press-event', (_actor, event) => {
            if (!isContextMenuKey(event))
                return Clutter.EVENT_PROPAGATE;
            this._openPanelMenu(button, panel, event);
            return Clutter.EVENT_STOP;
        });
        return button;
    }

    _openPanelMenu(button, panel, event = null) {
        this._applicationsMenu.close();
        this._destroyPanelMenu();
        const menu = new PopupMenu.PopupMenu(button, 0.5, panelSide(this._settings));
        menu.addAction(_('Edit panel…'), () => this._openPreferences());
        menu.addAction(_('Add icons…'), () => this._applicationsMenu.showAllApplications(panel));
        const remove = new PopupMenu.PopupSubMenuMenuItem(_('Remove pinned icon'));
        for (const id of global.settings.get_strv('favorite-apps')) {
            const app = Shell.AppSystem.get_default().lookup_app(id);
            remove.menu.addAction(app?.get_name() ?? id, () => {
                global.settings.set_strv('favorite-apps',
                    global.settings.get_strv('favorite-apps').filter(favorite => favorite !== id));
            });
        }
        remove.setSensitive(remove.menu.numMenuItems > 0);
        menu.addMenuItem(remove);
        Main.layoutManager.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        const manager = new PopupMenu.PopupMenuManager(button);
        manager.addMenu(menu);
        this._panelMenu = {menu, manager, button};
        openContextMenu(menu, manager, event);
    }

    _destroyPanelMenu() {
        if (!this._panelMenu)
            return;
        const {menu, manager} = this._panelMenu;
        closeContextMenu(menu);
        manager.removeMenu(menu);
        menu.destroy();
        this._panelMenu = null;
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
            const launcher = this._createLauncher(panel);
            launcher.connect('clicked', () => this._applicationsMenu.toggle(panel));
            panel.add_child(launcher);
            const container = new St.BoxLayout({
                style_class: 'zorin-task-container',
                ...boxLayoutProps(vertical),
            });
            const viewport = new St.ScrollView({
                style_class: 'zorin-task-viewport',
                hscrollbar_policy: vertical ? St.PolicyType.NEVER : St.PolicyType.EXTERNAL,
                vscrollbar_policy: vertical ? St.PolicyType.EXTERNAL : St.PolicyType.NEVER,
                x_expand: !vertical,
                y_expand: vertical,
                y_align: vertical ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER,
            });
            setScrollChild(viewport, container);
            panel.add_child(viewport);
            const mirror = this._createStatusMirror(panel, vertical);
            panel.add_child(mirror);
            const showDesktop = this._safe('secondary show desktop button', () =>
                new ShowDesktopButton(panel, this._settings, this._showDesktop));
            const taskbar = new TaskbarManager(
                container, panel, this._settings, monitor.index);
            viewport.connect('notify::allocation', () =>
                taskbar.setAvailableSize(vertical ? viewport.height : viewport.width));
            const strut = new St.Widget({reactive: false});
            addStrutChrome(strut);
            addPanelChrome(panel, false);
            taskbar.enable();
            this._secondaryPanels.push({
                panel, taskbar, monitor, strut, launcher, mirror, showDesktop, solid: false,
            });
        }
        this._updateLauncherIcon();
        this._updateAppearance();
        this._checkWindows();
    }

    // GNOME indicators can only live in one panel, so secondary panels show a
    // live clone and forward clicks to the real indicator menus.
    _createStatusMirror(panel, vertical) {
        const clone = new Clutter.Clone({source: this._statusContainer});
        const mirror = new St.Bin({
            style_class: 'zorin-status-mirror',
            reactive: true,
            child: clone,
            x_align: vertical ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: !vertical,
        });
        mirror.connect('button-press-event', (_actor, event) => {
            if (![Clutter.BUTTON_PRIMARY, Clutter.BUTTON_SECONDARY].includes(event.get_button()))
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            return this._statusArea?.activateAt(clone, x, y, panel)
                ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
        });
        return mirror;
    }

    _destroySecondaryPanels() {
        this._destroyPanelMenu();
        for (const entry of this._secondaryPanels ?? []) {
            if (this._applicationsMenu?._panel === entry.panel) {
                this._applicationsMenu.close();
                this._applicationsMenu._panel = this._panel;
            }
            entry.taskbar.disable();
            entry.showDesktop?.destroy();
            removeActor(entry.panel);
            removeActor(entry.strut);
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
        const allWindows = this._getPanelWindows();
        const windows = allWindows.filter(window => window.get_monitor() === monitor?.index);

        const maximized = window => {
            try {
                if (typeof window?.get_maximized === 'function') {
                    const flags = window.get_maximized();
                    if (typeof flags === 'number')
                        return flags === Meta.MaximizeFlags.BOTH;
                }
            } catch {
                // GNOME 50 proxies can expose a missing GI method.
            }
            return Boolean(window?.maximized_horizontally) &&
                Boolean(window?.maximized_vertically);
        };
        const fullscreen = window => {
            try {
                if (typeof window?.is_fullscreen === 'function')
                    return window.is_fullscreen();
            } catch {
                // Missing fullscreen introspection is not an extension failure.
            }
            return false;
        };
        const solid = windows.some(window => maximized(window) || fullscreen(window));
        const edge = windows.some(maximized);
        let changed = edge !== this._edge;
        this._edge = edge;
        if (solid !== this._solid) {
            this._solid = solid;
            changed = true;
        }
        for (const entry of this._secondaryPanels) {
            const secondaryWindows = allWindows.filter(window =>
                window.get_monitor() === entry.monitor.index);
            const nextEdge = secondaryWindows.some(maximized);
            const nextSolid = secondaryWindows.some(window =>
                maximized(window) || fullscreen(window));
            if (entry.edge !== nextEdge || entry.solid !== nextSolid)
                changed = true;
            entry.edge = nextEdge;
            entry.solid = nextSolid;
        }
        if (changed) {
            this._updateGeometry();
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
                this._taskbar?.hasOpenMenu() ||
                this._statusArea?.hasOpenMenu();
            hide = overlaps && !busy;
        }
        this._setHidden(hide);
    }

    _getPanelWindows() {
        const workspace = global.workspace_manager.get_active_workspace();
        const windows = global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => window && window.get_window_type() === Meta.WindowType.NORMAL);
        const current = new Set(windows);
        for (const [window, ids] of this._windowSignals) {
            if (current.has(window))
                continue;
            for (const id of ids)
                window.disconnect(id);
            this._windowSignals.delete(window);
        }
        for (const window of windows) {
            if (this._windowSignals.has(window))
                continue;
            const ids = ['workspace-changed', 'notify::minimized', 'unmanaged']
                .map(signal => window.connect(signal, () => this._queueWindowCheck()));
            this._windowSignals.set(window, ids);
        }
        return windows.filter(window =>
            !window.minimized && window.located_on_workspace(workspace));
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
            onComplete: () => this._realignIcons(),
        });
    }

    _realignIcons() {
        this._taskbar?.realignIcons();
        alignToPixelGrid(this._launcher?._zorinIcon);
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

        const rect = this._panelRect(monitor,
            this._settings.get_boolean('panel-floating') && !this._edge);
        const strut = this._panelRect(monitor, false, rect.margin);
        this._panel.set_position(rect.x, rect.y);
        this._panel.set_size(rect.width, rect.height);
        this._strut.set_position(strut.x, strut.y);
        this._strut.set_size(strut.width, strut.height);
        for (const entry of this._secondaryPanels ?? []) {
            const secondaryRect = this._panelRect(entry.monitor,
                this._settings.get_boolean('panel-floating') && !entry.edge);
            const secondaryStrut = this._panelRect(entry.monitor, false, secondaryRect.margin);
            entry.panel.set_position(secondaryRect.x, secondaryRect.y);
            entry.panel.set_size(secondaryRect.width, secondaryRect.height);
            entry.strut.set_position(secondaryStrut.x, secondaryStrut.y);
            entry.strut.set_size(secondaryStrut.width, secondaryStrut.height);
        }
        if (this._applicationsMenu?._isOpen)
            this._applicationsMenu._position();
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
            .reduce((sum, actor) => sum + (vertical ? actor.height : actor.width), 0) +
            (siblings.filter(actor => actor.visible).length - 1) * spacing;
        const node = this._panel.get_theme_node();
        const padding = vertical
            ? node.get_vertical_padding() : node.get_horizontal_padding();
        const available = Math.max(1, (vertical ? this._panel.height : this._panel.width) -
            otherSize - padding);
        this._taskbar?.setAvailableSize(available);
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
        this._realignIcons();
    }

    _updateAppearance() {
        if (!this._panel)
            return;
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        const padding = vertical ? 2 : this._settings.get_int('panel-horizontal-padding');
        const showDesktop = this._settings.get_boolean('show-desktop-button');
        const fontStyle = getFontStyle(this._settings, 'panel', getMonitorScale());
        const extraStyle =
            `padding-left: ${padding}px; ` +
            `padding-right: ${showDesktop && !vertical ? 0 : padding}px; ` +
            (showDesktop && vertical ? 'padding-bottom: 0; ' : '') +
            `spacing: ${this._settings.get_int('panel-spacing')}px; ` +
            `${fontStyle}`;
        const floating = this._settings.get_boolean('panel-floating') && !this._edge;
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
            const secondaryFloating = this._settings.get_boolean('panel-floating') && !entry.edge;
            const style = `${secondaryFloating ? `border-radius: ${radius}px;` : ''} ${extraStyle}`;
            const secondaryPalette = applyTheme(entry.panel, this._settings, style);
            if (this._settings.get_boolean('dynamic-transparency') && !entry.solid)
                entry.panel.style +=
                    ` background-color: ${withAlpha(secondaryPalette.background, 0.62)};`;
            if (secondaryFloating)
                entry.panel.add_style_class_name('zorin-floating');
            else
                entry.panel.remove_style_class_name('zorin-floating');
        }
        this._applicationsMenu?.updateTheme();
        this._statusArea?.updateTheme();
    }

    _updateLauncherIcon() {
        const launchers = [
            [this._launcher, null],
            ...this._secondaryPanels.map(entry => [entry.launcher, entry.monitor.index]),
        ];
        for (const [launcher, monitorIndex] of launchers) {
            const icon = launcher?._zorinIcon;
            if (!icon)
                continue;
            const configured = this._settings.get_string('app-menu-icon');
            let size = this._settings.get_int('launcher-icon-size');
            if (primaryIconName(configured) === 'hadassaos-logo')
                size += 4;
            if (['left', 'right'].includes(this._settings.get_string('panel-position')))
                size = Math.min(size, this._settings.get_int('panel-height') - 12);
            icon.icon_size = snapIconSize(size, getMonitorScale(monitorIndex));
            icon.gicon = getLauncherIcon(configured,
                this._settings.get_string('app-menu-icon-style') === 'symbolic');
            icon.y_align = Clutter.ActorAlign.CENTER;
            icon.x_align = Clutter.ActorAlign.CENTER;
        }
    }
}
