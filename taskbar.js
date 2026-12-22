import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {AppMenu} from 'resource:///org/gnome/shell/ui/appMenu.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {getAccent, getDesktopSettings, withAlpha} from './appearance.js';
import {
    alignToPixelGrid, boxLayoutProps, closeContextMenu, getMonitorScale, getScaleFactor,
    getTaskWindows, isContextMenuKey, openContextMenu, panelSide, setScrollChild,
    watchPixelGrid,
} from './compat.js';
import {snapIconSize} from './pixelGrid.js';
import {WindowPreviewManager} from './windowPreview.js';

const QUEUE_DELAY = 60;
const DRAG_THRESHOLD = 8;
const SCROLL_INTERVAL_US = 220000;
const LAUNCHER_ENTRY_IFACE = 'com.canonical.Unity.LauncherEntry';
const REFRESH_KEYS = [
    'icon-size', 'panel-accent-color', 'task-horizontal-padding',
    'show-running-apps', 'group-windows', 'show-window-titles',
    'current-monitor-only', 'show-badges', 'use-system-accent', 'panel-position',
    'panel-height',
];

export class TaskbarManager {
    constructor(container, panel, settings, monitorIndex = null) {
        this._container = container;
        this._settings = settings;
        this._monitorIndex = monitorIndex;
        this._appSystem = Shell.AppSystem.get_default();
        this._favorites = AppFavorites.getAppFavorites();
        this._previews = new WindowPreviewManager(panel, settings, monitorIndex);
        this._signals = [];
        this._windowSignals = [];
        this._geometryWindows = new Set();
        this._menus = [];
        this._idleId = 0;
        this._runningOrder = [];
        this._dragState = null;
        this._pendingRefresh = false;
        this._launcherEntries = new Map();
        this._launcherSubscription = 0;
        this._sourceSignals = [];
        this._buttons = [];
        this._overflowRows = [];
        this._overflowId = 0;
    }

    enable() {
        this._connect(this._appSystem, 'installed-changed', () => this._queueRefresh());
        this._connect(this._appSystem, 'app-state-changed', () => this._queueRefresh());
        this._connect(this._favorites, 'changed', () => this._queueRefresh());
        this._connect(global.workspace_manager, 'active-workspace-changed',
            () => this._queueRefresh());
        this._connect(global.display, 'window-created', () => this._queueRefresh());
        this._connect(global.display, 'restacked', () => this._queueRefresh());
        this._connect(global.display, 'notify::focus-window', () => this._queueRefresh());
        this._connect(global.window_manager, 'minimize', () => this._queueRefresh());
        this._connect(global.window_manager, 'map', () => this._queueRefresh());
        this._connect(global.window_manager, 'destroy', () => this._queueRefresh());
        for (const key of REFRESH_KEYS) {
            this._connect(this._settings, `changed::${key}`,
                () => this._queueRefresh());
        }
        const desktopSettings = getDesktopSettings();
        if (desktopSettings.settings_schema.has_key('accent-color')) {
            this._connect(desktopSettings, 'changed::accent-color',
                () => this._queueRefresh());
        }
        this._connect(global.display, 'window-entered-monitor',
            () => this._queueRefresh());
        this._connect(Main.layoutManager, 'monitors-changed',
            () => this._queueRefresh());
        this._watchBadges();
        this._createOverflow();
        this._refresh();
    }

    disable() {
        this._cancelDrag();
        this._unwatchBadges();
        this._previews.destroy();
        this._removeIdle();
        if (this._overflowId) {
            GLib.source_remove(this._overflowId);
            this._overflowId = 0;
        }
        for (const [object, id] of this._signals)
            object.disconnect(id);
        this._signals = [];
        for (const [window, ids] of this._windowSignals) {
            for (const id of ids)
                window.disconnect(id);
        }
        this._windowSignals = [];
        this._destroyMenus();
        if (this._overflowMenu) {
            closeContextMenu(this._overflowMenu);
            this._overflowManager.removeMenu(this._overflowMenu);
            this._overflowMenu.destroy();
            this._overflowMenu = null;
        }
        for (const window of this._geometryWindows)
            window.set_icon_geometry(null);
        this._geometryWindows.clear();
        this._container.destroy_all_children();
        this._buttons = [];
        this._overflowRows = [];
    }

    _connect(object, signal, callback) {
        this._signals.push([object, object.connect(signal, callback)]);
    }

    _queueRefresh() {
        if (this._idleId)
            return;

        this._idleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, QUEUE_DELAY, () => {
            this._idleId = 0;
            if (this._dragState)
                this._pendingRefresh = true;
            else
                this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _removeIdle() {
        if (!this._idleId)
            return;
        GLib.source_remove(this._idleId);
        this._idleId = 0;
    }

    _refresh() {
        this._cancelDrag();

        const favoriteApps = this._favorites.getFavorites();
        const tracker = Shell.WindowTracker.get_default();
        const running = [];
        if (this._settings.get_boolean('show-running-apps')) {
            for (const app of this._appSystem.get_running())
                running.push(app);
            for (const actor of global.get_window_actors()) {
                const app = tracker.get_window_app(actor.meta_window);
                if (app && !running.includes(app))
                    running.push(app);
            }
        }
        const extra = running.filter(app => !favoriteApps.includes(app));
        extra.sort((a, b) => this._orderOf(a) - this._orderOf(b));
        this._runningOrder = extra.map(app => app.get_id());
        this._syncWindowSignals();

        const grouped = this._settings.get_boolean('group-windows');
        const existing = new Set(this._buttons);
        const settingsSignature = REFRESH_KEYS.map(key =>
            this._settings.get_value(key).deepUnpack());
        const desired = [];
        for (const [apps, favorite] of [[favoriteApps, true], [extra, false]]) {
            for (const app of apps) {
                const windows = this._getWindows(app);
                const groups = grouped || windows.length <= 1 ? [windows]
                    : windows.map(window => [window]);
                for (const group of groups) {
                    const signature = JSON.stringify([
                        settingsSignature, getAccent(this._settings), favorite,
                        app.get_name(),
                        this._settings.get_boolean('show-window-titles')
                            ? group.map(window => window.get_title()) : [],
                    ]);
                    let button = [...existing].find(actor =>
                        actor._zorinApp === app && actor._zorinSignature === signature &&
                        actor._zorinWindows.length === group.length &&
                        actor._zorinWindows.every((window, i) => window === group[i]));
                    if (button) {
                        existing.delete(button);
                        this._updateActive(button);
                    } else {
                        button = this._createAppButton(app, group, favorite);
                        button._zorinSignature = signature;
                        this._container.add_child(button);
                    }
                    this._updateBadge(button);
                    desired.push(button);
                }
            }
        }
        for (const button of existing) {
            this._destroyMenus(button);
            button.destroy();
        }
        this._buttons = desired;
        this._syncOverflow();
        const windows = new Set(desired.flatMap(button => button._zorinWindows));
        for (const window of this._geometryWindows) {
            if (!windows.has(window)) {
                window.set_icon_geometry(null);
                this._geometryWindows.delete(window);
            }
        }
    }

    hasOpenMenu() {
        return Boolean(this._overflowMenu?.isOpen) || this._menus.some(([menu]) => menu.isOpen);
    }

    realignIcons() {
        for (const button of this._buttons)
            alignToPixelGrid(button._zorinIconTexture);
    }

    setAvailableSize(size) {
        size = Math.max(0, Math.floor(size));
        if (size === this._availableSize)
            return;
        this._availableSize = size;
        if (this._overflowId || !this._overflowMenu)
            return;
        this._overflowId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._overflowId = 0;
            if (!this._dragState)
                this._syncOverflow();
            else
                this._pendingRefresh = true;
            return GLib.SOURCE_REMOVE;
        });
    }

    _createOverflow() {
        const button = this._overflowButton = new St.Button({
            style_class: 'zorin-task-button zorin-task-overflow-toggle',
            accessible_name: _('More taskbar applications'),
            can_focus: true,
            toggle_mode: true,
            visible: false,
            child: new St.Icon({icon_name: 'view-more-symbolic', icon_size: 20}),
        });
        const menu = this._overflowMenu = new PopupMenu.PopupMenu(
            button, 0.5, panelSide(this._settings));
        const manager = this._overflowManager = new PopupMenu.PopupMenuManager(button);
        Main.layoutManager.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        manager.addMenu(menu);
        const item = new PopupMenu.PopupBaseMenuItem({
            style_class: 'zorin-task-overflow-item',
            reactive: false,
            can_focus: false,
            activate: false,
        });
        const viewport = new St.ScrollView({
            style_class: 'zorin-task-overflow-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._overflowContent = new St.BoxLayout({
            ...boxLayoutProps(true),
            style_class: 'zorin-task-overflow-content',
        });
        setScrollChild(viewport, this._overflowContent);
        item.add_child(viewport);
        menu.addMenuItem(item);
        this._container.add_child(button);
        button.connect('clicked', () => {
            if (menu.isOpen)
                closeContextMenu(menu);
            else
                openContextMenu(menu, manager);
        });
        button.connect('notify::allocation', () => {
            for (const appButton of this._buttons) {
                if (appButton.get_parent() !== this._container)
                    this._updateIconGeometry(appButton);
            }
        });
        menu.connect('open-state-changed', (_menu, open) => {
            button.checked = open;
            if (!open)
                this._previews.close();
        });
        this._connect(this._settings, 'changed::panel-position', () => {
            closeContextMenu(menu);
            menu._boxPointer.updateArrowSide(panelSide(this._settings));
        });
        this._connect(this._settings, 'changed::task-spacing', () => this._queueRefresh());
    }

    _syncOverflow() {
        const buttons = this._buttons;
        const vertical = ['left', 'right'].includes(this._settings.get_string('panel-position'));
        const scale = getScaleFactor();
        const spacing = this._settings.get_int('task-spacing') * scale;
        const node = this._container.get_theme_node();
        const padding = vertical ? node.get_vertical_padding() : node.get_horizontal_padding();
        const sizes = buttons.map(button => vertical
            ? button.get_preferred_height(-1)[1] : button.get_preferred_width(-1)[1]);
        const budget = (this._availableSize ?? Infinity) - padding;
        const total = sizes.reduce((sum, size) => sum + size + spacing, -spacing);
        let visible = buttons.length;
        if (total > budget) {
            const toggle = this._overflowButton;
            let remaining = budget - (vertical
                ? toggle.get_preferred_height(-1)[1] : toggle.get_preferred_width(-1)[1]);
            visible = 0;
            while (visible < sizes.length && sizes[visible] + spacing <= remaining) {
                remaining -= sizes[visible] + spacing;
                visible++;
            }
        }
        const hidden = buttons.length > visible;
        const focus = global.stage.get_key_focus();
        const focusInBar = buttons.indexOf(focus);
        if (hidden)
            this._overflowButton.show();
        else if (this._overflowMenu.isOpen)
            closeContextMenu(this._overflowMenu);

        const place = (button, parent, index) => {
            const previous = button.get_parent();
            if (previous !== parent) {
                this._destroyMenus(button);
                previous?.remove_child(button);
                parent.insert_child_at_index(button, index);
                this._updateIconGeometry(button);
            } else if (parent.get_child_at_index(index) !== button) {
                parent.set_child_at_index(button, index);
            }
        };
        buttons.slice(0, visible).forEach((button, index) =>
            place(button, this._container, index));

        const monitor = this._monitorIndex === null
            ? Main.layoutManager.primaryMonitor
            : Main.layoutManager.monitors[this._monitorIndex];
        const rowLimit = Math.min(440 * scale, (monitor?.width ?? global.stage.width) - 56 * scale);
        let rows = 0;
        let index = 0;
        let width = 0;
        for (const button of buttons.slice(visible)) {
            const size = button.get_preferred_width(-1)[1] + 4 * scale;
            if (!rows || (index && (index === 6 || width + size > rowLimit))) {
                rows++;
                index = 0;
                width = 0;
            }
            if (!this._overflowRows[rows - 1]) {
                const row = new St.BoxLayout({style_class: 'zorin-task-overflow-row'});
                this._overflowContent.add_child(row);
                this._overflowRows.push(row);
            }
            place(button, this._overflowRows[rows - 1], index++);
            width += size;
        }
        for (const row of this._overflowRows.splice(rows))
            row.destroy();
        if (focusInBar >= visible && !this._overflowMenu.isOpen)
            this._overflowButton.grab_key_focus();
        else if (!hidden && focus === this._overflowButton)
            buttons.at(-1)?.grab_key_focus();
        this._overflowButton.visible = hidden;
    }

    _updateActive(button) {
        const active = button._zorinWindows.some(window => window.has_focus());
        button.checked = active;
        for (const [index, indicator] of button._zorinIndicators.get_children().entries()) {
            if (index === 0 && active) {
                indicator.add_style_class_name('active');
                indicator.style = `background-color: ${getAccent(this._settings)};`;
            } else {
                indicator.remove_style_class_name('active');
                indicator.style = '';
            }
        }
    }

    _orderOf(app) {
        const index = this._runningOrder.indexOf(app.get_id());
        return index < 0 ? Number.MAX_SAFE_INTEGER : index;
    }

    _syncWindowSignals() {
        const windows = global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => window);
        const windowsSet = new Set(windows);

        this._windowSignals = this._windowSignals.filter(([window, ids]) => {
            if (windowsSet.has(window))
                return true;
            for (const id of ids)
                window.disconnect(id);
            return false;
        });

        const connected = new Set(
            this._windowSignals.map(([window]) => window));
        for (const window of windows) {
            if (connected.has(window))
                continue;
            const ids = [
                window.connect('notify::minimized', () => this._queueRefresh()),
                window.connect('notify::title', () => this._queueRefresh()),
                window.connect('workspace-changed', () => this._queueRefresh()),
                window.connect('unmanaged', () => this._queueRefresh()),
            ];
            this._windowSignals.push([window, ids]);
        }
    }

    _createAppButton(app, windows, favorite) {
        const active = windows.some(window => window.has_focus());
        const button = new St.Button({
            style_class: 'zorin-task-button',
            can_focus: true,
            reactive: true,
            accessible_name: app.get_name(),
            toggle_mode: true,
            checked: active,
        });
        button._zorinApp = app;
        button._zorinWindows = windows;
        button._zorinFavorite = favorite;
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        const padding = vertical ? 0 : this._settings.get_int('task-horizontal-padding');
        button.x_expand = vertical;
        const baseStyle = `padding-left: ${padding}px; padding-right: ${padding}px;`;
        button.style = baseStyle;

        const iconSize = snapIconSize(vertical
            ? Math.min(this._settings.get_int('icon-size'),
                this._settings.get_int('panel-height') - 12)
            : this._settings.get_int('icon-size'), getMonitorScale(this._monitorIndex));
        const iconWrap = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconTexture = app.create_icon_texture(iconSize);
        iconWrap.add_child(iconTexture);
        button._zorinIconTexture = iconTexture;
        watchPixelGrid(iconTexture, button);

        if (this._settings.get_boolean('show-badges')) {
            const badge = new St.Label({
                style_class: 'zorin-task-badge',
                x_align: Clutter.ActorAlign.END,
                y_align: Clutter.ActorAlign.START,
                visible: false,
            });
            const track = new St.Widget({
                style_class: 'zorin-task-progress',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.END,
                width: iconSize,
                visible: false,
            });
            const fill = new St.Widget({
                style_class: 'zorin-task-progress-fill',
                style: `background-color: ${getAccent(this._settings)};`,
            });
            track.add_child(fill);
            iconWrap.add_child(badge);
            iconWrap.add_child(track);
            button._zorinBadge = {badge, track, fill, iconSize};
        }

        const iconColumn = new St.BoxLayout({
            ...boxLayoutProps(true),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        iconColumn.add_child(iconWrap);

        const indicators = new St.BoxLayout({
            style_class: 'zorin-task-indicators',
            x_align: Clutter.ActorAlign.CENTER,
        });
        button._zorinIndicators = indicators;
        const count = Math.min(windows.length, 3);
        for (let i = 0; i < count; i++) {
            indicators.add_child(new St.Widget({
                style_class: i === 0 && active
                    ? 'zorin-task-indicator active'
                    : 'zorin-task-indicator',
            }));
            if (i === 0 && active) {
                indicators.get_last_child().style =
                    `background-color: ${getAccent(this._settings)};`;
            }
        }
        iconColumn.add_child(indicators);

        const content = new St.BoxLayout({
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        content.add_child(iconColumn);
        if (!['left', 'right'].includes(this._settings.get_string('panel-position')) &&
            !this._settings.get_boolean('group-windows') &&
            this._settings.get_boolean('show-window-titles') &&
            windows.length === 1) {
            const title = new St.Label({
                style_class: 'zorin-task-title',
                text: windows[0].get_title() || app.get_name(),
                y_align: Clutter.ActorAlign.CENTER,
            });
            button.accessible_name = `${app.get_name()}: ${title.text}`;
            title.clutter_text.ellipsize = 3;
            content.add_child(title);
        }
        button.set_child(content);

        button.connect('clicked', (_button, clickButton) => {
            this._previews.close();
            button._suppressPreview = true;
            if (button.get_parent() !== this._container)
                closeContextMenu(this._overflowMenu);
            this._activate(app, windows, clickButton);
        });
        button.connect('button-press-event', (_actor, event) => {
            const pressed = event.get_button();
            if (pressed === Clutter.BUTTON_PRIMARY) {
                if (button.get_parent() === this._container)
                    this._beginDragTracking(button, event);
                return Clutter.EVENT_PROPAGATE;
            }
            if (pressed !== Clutter.BUTTON_SECONDARY)
                return Clutter.EVENT_PROPAGATE;
            this._previews.close();
            this._openAppMenu(app, windows, button, event);
            return Clutter.EVENT_STOP;
        });
        button.connect('scroll-event', (_actor, event) =>
            this._cycleWindows(windows, event));
        button.connect('key-press-event', (_actor, event) => {
            if (!isContextMenuKey(event))
                return Clutter.EVENT_PROPAGATE;
            this._previews.close();
            this._openAppMenu(app, windows, button, event);
            return Clutter.EVENT_STOP;
        });
        button.connect('notify::hover', () => {
            if (!button.hover) {
                button._suppressPreview = false;
                button.style = baseStyle;
                this._previews.scheduleClose();
            } else if (!button._suppressPreview && !this._dragState) {
                const accent = getAccent(this._settings);
                button.style = `${baseStyle} ` +
                    `background-color: ${withAlpha(accent, 0.16)}; ` +
                    `border-color: ${withAlpha(accent, 0.22)}; ` +
                    'box-shadow: none;';
                this._previews.scheduleShow(app, button);
            }
        });
        button.connect('destroy', () => this._previews.close());
        button.connect('notify::allocation', () =>
            this._updateIconGeometry(button));
        return button;
    }

    _updateBadge(button) {
        const overlay = button._zorinBadge;
        if (!overlay)
            return;
        const app = button._zorinApp;
        const entry = this._launcherEntries.get(app.get_id());
        const count = this._badgeCount(app, entry);
        const {badge, track, fill, iconSize} = overlay;
        badge.visible = count > 0;
        if (badge.visible)
            badge.text = count > 99 ? '99+' : String(count);
        track.visible = Boolean(entry?.progressVisible);
        if (track.visible)
            fill.width = Math.round(iconSize * Math.min(Math.max(entry.progress ?? 0, 0), 1));
    }

    _badgeCount(app, entry) {
        if (entry?.countVisible)
            return entry.count;
        let total = 0;
        try {
            // MessageTray source internals differ between Shell versions.
            for (const source of Main.messageTray.getSources()) {
                if (source.app?.get_id?.() === app.get_id())
                    total += source.count ?? source.notifications?.length ?? 0;
            }
        } catch {
            return 0;
        }
        return total;
    }

    _watchBadges() {
        try {
            this._launcherSubscription = Gio.DBus.session.signal_subscribe(
                null, LAUNCHER_ENTRY_IFACE, 'Update', null, null,
                Gio.DBusSignalFlags.NONE,
                (_connection, _sender, _path, _iface, _signal, parameters) =>
                    this._onLauncherEntry(parameters));
        } catch (error) {
            logError(error, 'Zorin Style Panel: launcher entries unavailable');
        }
        this._connect(Main.messageTray, 'source-added', (_tray, source) => {
            this._watchSource(source);
            this._queueRefresh();
        });
        this._connect(Main.messageTray, 'source-removed', () => this._queueRefresh());
        for (const source of Main.messageTray.getSources())
            this._watchSource(source);
    }

    _watchSource(source) {
        if (this._sourceSignals.some(([watched]) => watched === source))
            return;
        try {
            const countId = source.connect(
                'notify::count', () => this._queueRefresh());
            const destroyId = source.connect('destroy', () => {
                this._sourceSignals = this._sourceSignals.filter(
                    ([watched]) => watched !== source);
            });
            this._sourceSignals.push([source, [countId, destroyId]]);
        } catch {
            // Sources without a count property are simply not tracked.
        }
    }

    _unwatchBadges() {
        if (this._launcherSubscription) {
            Gio.DBus.session.signal_unsubscribe(this._launcherSubscription);
            this._launcherSubscription = 0;
        }
        for (const [source, ids] of this._sourceSignals) {
            for (const id of ids) {
                try {
                    source.disconnect(id);
                } catch {
                    // The source may already be destroyed.
                }
            }
        }
        this._sourceSignals = [];
        this._launcherEntries.clear();
    }

    _onLauncherEntry(parameters) {
        const [uri, properties] = parameters.deepUnpack();
        const id = uri.replace(/^application:\/\//, '');
        const entry = this._launcherEntries.get(id) ?? {};
        const values = Object.fromEntries(
            Object.entries(properties).map(([key, value]) => [key, value.unpack()]));
        if ('count' in values)
            entry.count = Number(values.count);
        if ('count-visible' in values)
            entry.countVisible = values['count-visible'];
        if ('progress' in values)
            entry.progress = values.progress;
        if ('progress-visible' in values)
            entry.progressVisible = values['progress-visible'];
        this._launcherEntries.set(id, entry);
        this._queueRefresh();
    }

    _cycleWindows(windows, event) {
        if (!this._settings.get_boolean('scroll-cycle-windows') ||
            windows.length < 2)
            return Clutter.EVENT_PROPAGATE;

        const direction = event.get_scroll_direction();
        if (direction !== Clutter.ScrollDirection.UP &&
            direction !== Clutter.ScrollDirection.DOWN)
            return Clutter.EVENT_PROPAGATE;

        const now = GLib.get_monotonic_time();
        if (now - (this._lastScroll ?? 0) < SCROLL_INTERVAL_US)
            return Clutter.EVENT_STOP;
        this._lastScroll = now;

        const current = Math.max(windows.findIndex(window => window.has_focus()), 0);
        const step = direction === Clutter.ScrollDirection.UP ? -1 : 1;
        const target = windows[(current + step + windows.length) % windows.length];
        if (target.minimized)
            target.unminimize();
        Main.activateWindow(target);
        return Clutter.EVENT_STOP;
    }

    _beginDragTracking(button, event) {
        this._cancelDrag();
        const [startX, startY] = event.get_coords();
        const state = this._dragState = {
            button, startX, startY, dragging: false, id: 0,
        };
        state.id = global.stage.connect('captured-event', (_stage, captured) => {
            const type = captured.type();
            if (type === Clutter.EventType.MOTION) {
                const [x, y] = captured.get_coords();
                if (!state.dragging &&
                    Math.hypot(x - state.startX, y - state.startY) > DRAG_THRESHOLD) {
                    state.dragging = true;
                    this._previews.close();
                    button.opacity = 170;
                    button.get_parent()?.set_child_above_sibling(button, null);
                }
                if (state.dragging) {
                    const vertical = ['left', 'right'].includes(
                        this._settings.get_string('panel-position'));
                    button.translation_x = vertical ? 0 : x - state.startX;
                    button.translation_y = vertical ? y - state.startY : 0;
                    return Clutter.EVENT_STOP;
                }
            } else if (type === Clutter.EventType.BUTTON_RELEASE) {
                const dragged = state.dragging;
                this._finishDrag(dragged);
                if (dragged) {
                    button.fake_release();
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _finishDrag(apply) {
        const state = this._dragState;
        if (!state)
            return;
        this._dragState = null;
        global.stage.disconnect(state.id);
        const {button} = state;
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        const container = this._container;
        const siblings = container.get_children().filter(child =>
            child !== button && child._zorinFavorite === button._zorinFavorite);
        const center = actor => {
            const axis = vertical ? 1 : 0;
            return actor.get_transformed_position()[axis] +
                actor.get_transformed_size()[axis] / 2;
        };
        const draggedCenter = button.get_stage() ? center(button) : 0;
        button.translation_x = 0;
        button.translation_y = 0;
        button.opacity = 255;

        if (apply && button.get_stage()) {
            const order = [];
            for (const child of siblings) {
                const id = child._zorinApp.get_id();
                if (!order.includes(id))
                    order.push(id);
            }
            const before = siblings.filter(child => center(child) < draggedCenter);
            const lastBefore = before.length ? before[before.length - 1] : null;
            const lastId = lastBefore?._zorinApp.get_id();
            const draggedId = button._zorinApp.get_id();
            const position = lastId ? order.indexOf(lastId) + 1 : 0;
            const withoutDragged = order.filter(id => id !== draggedId);
            const finalOrder = [...withoutDragged];
            finalOrder.splice(Math.min(position, withoutDragged.length), 0, draggedId);
            if (button._zorinFavorite) {
                this._favorites.moveFavoriteToPos(
                    draggedId, finalOrder.indexOf(draggedId));
            } else {
                this._runningOrder = finalOrder;
            }
            this._pendingRefresh = true;
        }
        if (this._pendingRefresh) {
            this._pendingRefresh = false;
            this._queueRefresh();
        }
    }

    _cancelDrag() {
        const state = this._dragState;
        if (!state)
            return;
        this._dragState = null;
        global.stage.disconnect(state.id);
        if (state.button.get_stage()) {
            state.button.translation_x = 0;
            state.button.translation_y = 0;
            state.button.opacity = 255;
        }
    }

    _updateIconGeometry(button) {
        const anchor = button.get_parent() === this._container ? button : this._overflowButton;
        if (!anchor?.mapped)
            return;

        const rect = new Mtk.Rectangle();
        [rect.x, rect.y] = anchor.get_transformed_position();
        [rect.width, rect.height] = anchor.get_transformed_size();
        if (!rect.width || !rect.height)
            return;

        for (const window of button._zorinWindows ?? []) {
            window.set_icon_geometry(rect);
            this._geometryWindows.add(window);
        }
    }

    _getWindows(app) {
        return getTaskWindows(app, this._settings, this._monitorIndex);
    }

    _activate(app, windows, clickButton) {
        if (clickButton === Clutter.BUTTON_MIDDLE && app.can_open_new_window()) {
            app.open_new_window(-1);
            return;
        }

        if (windows.length === 0) {
            app.activate();
            Main.overview.hide();
            return;
        }

        const focused = windows.find(window => window.has_focus());
        if (focused && !focused.minimized &&
            windows.length === 1) {
            focused.minimize();
            return;
        }

        const target = windows.find(window => window.minimized) ??
            windows.find(window =>
                window.showing_on_its_workspace()) ??
            windows[0];
        if (target.minimized)
            target.unminimize();
        Main.activateWindow(target);
        Main.overview.hide();
    }

    _openAppMenu(app, windows, button, event) {
        const menu = new AppMenu(button, panelSide(this._settings), {
            favoritesSection: true,
            showSingleWindows: true,
        });
        menu.setApp(app);
        this._addWindowActions(menu, windows);
        Main.layoutManager.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        const manager = new PopupMenu.PopupMenuManager(button);
        manager.addMenu(menu);
        this._menus.push([menu, manager, button]);
        openContextMenu(menu, manager, event);
    }

    _addWindowActions(menu, windows) {
        if (windows.length === 0)
            return;
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        if (windows.length > 1) {
            menu.addAction(_('Close all windows'), () => {
                for (const window of windows)
                    window.delete(global.get_current_time());
            });
        }

        const target = windows.find(window => window.has_focus()) ?? windows[0];
        const moveMenu = new PopupMenu.PopupSubMenuMenuItem(_('Move to'));
        const monitors = Main.layoutManager.monitors;
        if (monitors.length > 1) {
            for (const monitor of monitors) {
                if (monitor.index === target.get_monitor())
                    continue;
                moveMenu.menu.addAction(
                    _('Monitor %d').format(monitor.index + 1),
                    () => target.move_to_monitor(monitor.index));
            }
        }
        const workspaces = global.workspace_manager.n_workspaces;
        for (let i = 0; i < workspaces; i++) {
            if (i === target.get_workspace()?.index())
                continue;
            moveMenu.menu.addAction(
                _('Workspace %d').format(i + 1),
                () => target.change_workspace_index(i, false));
        }
        if (moveMenu.menu.numMenuItems > 0)
            menu.addMenuItem(moveMenu);
    }

    _destroyMenus(button = null) {
        this._menus = this._menus.filter(([menu, _manager, source]) => {
            if (button && source !== button)
                return true;
            menu.close();
            menu.destroy();
            return false;
        });
    }
}
