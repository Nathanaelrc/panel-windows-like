import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {
    getDesktopSettings,
    getPalette,
    getSystemAccent,
    isDarkColor,
    withAlpha,
} from './appearance.js';
import {
    boxLayoutProps, closeContextMenu, getBoxVertical, offsetBoxPointer,
    openContextMenu, panelSide, setBoxVertical, watchActorChildren,
} from './compat.js';
import {WorkspaceIndicator} from './panelExtras.js';
import {applyStatusTone, statusToneFor} from './statusTones.js';

// These boxes belong to Panel's internal layout. Reparenting existing actors
// preserves extension indicators and their menus; verify box names in Shell 45-51.
export class StatusAreaManager {
    constructor(container, panel, settings) {
        this._container = container;
        this._panel = panel;
        this._settings = settings;
        this._moved = [];
        this._menuSides = [];
        this._menuConnections = [];
        this._menuStates = new Map();
        this._menuTimeouts = new Set();
        this._allocationTimeouts = new Map();
        this._compact = new Map();
        this._indicatorGeometry = new Map();
        this._toneIcons = new Map();
        this._statusWatchSignals = [];
        this._statusSyncId = 0;
        this._watchingStatus = false;
        this._anchors = new Map();
        this._anchoredMenus = new Set();
        this._horizontalBluetooth = null;
        this._horizontalBluetoothState = null;
    }

    // Opens the real indicator menu for a point clicked on a Clutter.Clone of
    // the status container, anchored to the panel that shows that clone.
    activateAt(mirror, stageX, stageY, panel) {
        if (!this._statusGroup)
            return false;
        const [mirrorX, mirrorY] = mirror.get_transformed_position();
        const [containerX, containerY] = this._container.get_transformed_position();
        const x = containerX + stageX - mirrorX;
        const y = containerY + stageY - mirrorY;
        const targets = [[this._trayButton, this._trayMenu, this._trayManager]];
        for (const indicator of Object.values(Main.panel.statusArea)) {
            if (indicator?.menu && indicator.container &&
                this._statusGroup.contains(indicator.container))
                targets.push([indicator.container, indicator.menu, Main.panel.menuManager]);
        }
        for (const [actor, menu, manager] of targets) {
            if (!actor?.visible || !menu)
                continue;
            const [actorX, actorY] = actor.get_transformed_position();
            const [width, height] = actor.get_transformed_size();
            if (x < actorX || x >= actorX + width || y < actorY || y >= actorY + height)
                continue;
            if (menu.isOpen) {
                closeContextMenu(menu);
                return true;
            }
            this._anchors.set(menu, {
                panel,
                x: mirrorX + actorX - containerX + width / 2,
                y: mirrorY + actorY - containerY + height / 2,
            });
            openContextMenu(menu, manager);
            if (menu === this._trayMenu)
                this._keepAbovePanel(menu);
            return true;
        }
        return false;
    }

    _onMenuOpenState(menu, open) {
        if (open) {
            if (!this._anchors.has(menu) && this._anchoredMenus.delete(menu))
                this._getMenuOffset(menu)?.reset();
            return;
        }
        if (this._anchors.delete(menu))
            this._anchoredMenus.add(menu);
    }

    _getMenuOffset(menu) {
        return this._menuStates.get(menu)?.offset ??
            (menu === this._trayMenu ? this._trayOffset : null);
    }

    enable() {
        this._menuSides = [];
        this._leftVisible = Main.panel._leftBox.visible;
        this._rightVertical = getBoxVertical(Main.panel._rightBox);
        this._statusGroup = new St.BoxLayout({
            style_class: 'zorin-status-group',
            reactive: true,
            track_hover: true,
        });
        this._container.insert_child_at_index(this._statusGroup, 0);
        this._createTray();
        for (const [actor, signal] of [
            [this._statusGroup, 'notify::hover'],
            [global.stage, 'notify::key-focus'],
        ]) {
            this._statusWatchSignals.push([actor,
                actor.connect(signal, () => this._updateGroupHighlight())]);
        }
        for (const actor of [Main.panel._rightBox]) {
            const parent = actor.get_parent();
            if (!parent)
                continue;
            const children = parent.get_children();
            this._moved.push({
                actor,
                parent,
                index: children.indexOf(actor),
            });
            parent.remove_child(actor);
            this._statusGroup.add_child(actor);
        }
        this._horizontalBluetooth = new St.Icon({
            style_class: 'pwl-horizontal-bluetooth',
            icon_name: 'bluetooth-disabled-symbolic',
            icon_size: 16,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._horizontalBluetoothState = {};
        this._statusGroup.insert_child_at_index(this._horizontalBluetooth, 1);
        this._watchCompactBluetooth(
            this._horizontalBluetooth, this._horizontalBluetoothState);

        this._clockContainer = new St.BoxLayout({
            style_class: 'zorin-clock-container',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: true,
        });
        const dateContainer = Main.panel.statusArea.dateMenu?.container;
        if (dateContainer?.get_parent()) {
            const parent = dateContainer.get_parent();
            this._moved.push({
                actor: dateContainer,
                parent,
                index: parent.get_children().indexOf(dateContainer),
            });
            parent.remove_child(dateContainer);
            this._clockContainer.add_child(dateContainer);
            dateContainer.y_expand = true;
            dateContainer.y_align = Clutter.ActorAlign.CENTER;
            const dateMenu = Main.panel.statusArea.dateMenu;
            if (dateMenu) {
                dateMenu.y_expand = true;
                dateMenu.y_align = Clutter.ActorAlign.CENTER;
            }
        }
        this._statusGroup.add_child(this._clockContainer);
        Main.panel._leftBox?.hide();
        Main.panel._rightBox.y_expand = true;
        Main.panel._rightBox.y_align = Clutter.ActorAlign.CENTER;
        Main.panel._rightBox?.show();
        this.updatePosition();
        this._watchMenus();
        this._updateGroupHighlight();
        this._watchingStatus = true;
        this._statusWatchSignals.push(...watchActorChildren(
            Main.panel._rightBox, () => this._queueStatusSync()));
        const themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._statusWatchSignals.push([themeContext,
            themeContext.connect('notify::scale-factor', () => this._queueStatusSync())]);
        this._statusWatchSignals.push([Main.extensionManager,
            Main.extensionManager.connect('extension-state-changed',
                () => this._queueStatusSync())]);
        this._menuWatchId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT_IDLE, 5, () => {
                this._watchMenus();
                return GLib.SOURCE_CONTINUE;
            });
        this._themeSignal = this._settings.connect('changed', (_settings, key) => {
            if (key === 'panel-height')
                this._syncIndicatorGeometry();
            this._syncPopupTheme();
        });
    }

    hasOpenMenu() {
        return Boolean(this._trayMenu?.isOpen) ||
            [...this._menuStates.keys()].some(menu => menu.isOpen);
    }

    _createTray() {
        const button = new St.Button({
            style_class: 'zorin-tray-toggle',
            accessible_name: _('System shortcuts'),
            can_focus: true,
            toggle_mode: true,
            child: new St.Icon({icon_name: 'pan-up-symbolic', icon_size: 16}),
        });
        this._statusGroup.add_child(button);
        this._trayButton = button;
        const menu = this._trayMenu = new PopupMenu.PopupMenu(
            button, 0.5, panelSide(this._settings));
        Main.layoutManager.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        const manager = this._trayManager = Main.panel.menuManager;
        manager.addMenu(menu);
        const row = new PopupMenu.PopupBaseMenuItem({
            style_class: 'zorin-tray-row',
            reactive: false,
            can_focus: false,
            activate: false,
        });
        const tiles = new St.BoxLayout({style_class: 'zorin-tray-tiles'});
        row.add_child(tiles);
        menu.addMenuItem(row);
        this._workspaceIndicator = new WorkspaceIndicator(tiles, this._settings, () => {
            closeContextMenu(menu);
            Main.overview.toggle();
        });
        if (GLib.find_program_in_path('gnome-control-center')) {
            for (const [label, icon, page] of [
                [_('Bluetooth'), 'bluetooth-active-symbolic', 'bluetooth'],
                [_('VPN'), 'network-vpn-symbolic', 'network'],
                [_('Settings'), 'emblem-system-symbolic', ''],
            ]) {
                const content = new St.BoxLayout({
                    ...boxLayoutProps(true),
                    style_class: 'zorin-tray-tile-content',
                });
                content.add_child(new St.Icon({icon_name: icon, icon_size: 20}));
                content.add_child(new St.Label({text: label, x_align: Clutter.ActorAlign.CENTER}));
                const tile = new St.Button({
                    style_class: 'zorin-tray-tile',
                    accessible_name: label,
                    can_focus: true,
                    child: content,
                });
                tile.connect('clicked', () => {
                    closeContextMenu(menu);
                    try {
                        Util.trySpawn(['gnome-control-center', ...(page ? [page] : [])]);
                    } catch (error) {
                        Main.notifyError(_('Could not open Settings'), error.message);
                    }
                });
                tiles.add_child(tile);
            }
        } else {
            this._workspaceIndicator._button.bind_property(
                'visible', button, 'visible', GObject.BindingFlags.SYNC_CREATE);
        }
        button.connect('clicked', () => {
            if (menu.isOpen)
                closeContextMenu(menu);
            else
                openContextMenu(menu, manager);
        });
        this._trayOffset = offsetBoxPointer(menu._boxPointer);
        menu.connect('open-state-changed', (_menu, open) => {
            button.checked = open;
            this._onMenuOpenState(menu, open);
            this._updateGroupHighlight();
            if (open)
                this._keepAbovePanel(menu);
        });
    }

    disable() {
        this._watchingStatus = false;
        for (const [object, id] of this._statusWatchSignals)
            object.disconnect(id);
        this._statusWatchSignals = [];
        if (this._statusSyncId) {
            GLib.source_remove(this._statusSyncId);
            this._statusSyncId = 0;
        }
        this._restoreCompactIndicators();
        this._clearStatusTones();
        this._disconnectBluetoothState(this._horizontalBluetoothState);
        this._horizontalBluetooth?.destroy();
        this._horizontalBluetooth = null;
        this._horizontalBluetoothState = null;
        for (const [indicator, state] of this._indicatorGeometry) {
            indicator.disconnect(state.destroyId);
            indicator.height = state.height;
        }
        this._indicatorGeometry.clear();
        if (this._menuWatchId) {
            GLib.source_remove(this._menuWatchId);
            this._menuWatchId = 0;
        }
        if (this._themeSignal) {
            this._settings.disconnect(this._themeSignal);
            this._themeSignal = 0;
        }
        for (const id of this._menuTimeouts)
            GLib.source_remove(id);
        this._menuTimeouts.clear();
        for (const id of this._allocationTimeouts.values())
            GLib.source_remove(id);
        this._allocationTimeouts.clear();
        for (const menu of this._menuStates.keys()) {
            if (menu.isOpen)
                menu.close(0);
        }
        for (const [menu, id] of this._menuConnections)
            menu.disconnect(id);
        this._menuConnections = [];
        for (const state of this._menuStates.values()) {
            const actor = state.actor;
            state.offset?.restore();
            actor.translation_y = state.translationY;
            actor.reactive = state.reactive;
            for (const name of ['zorin-bottom-popup', 'zorin-popup-light', 'zorin-popup-dark']) {
                if (state.classes.includes(name))
                    actor.add_style_class_name(name);
                else
                    actor.remove_style_class_name(name);
            }
        }
        this._menuStates.clear();
        for (const {pointer, side} of this._menuSides) {
            if (!pointer || pointer.is_destroyed?.())
                continue;
            pointer._userArrowSide = side;
            pointer.updateArrowSide(side);
        }
        this._menuSides = [];
        this._workspaceIndicator?.destroy();
        this._workspaceIndicator = null;
        this._anchors.clear();
        this._anchoredMenus.clear();
        this._trayOffset?.restore();
        this._trayOffset = null;
        if (this._trayMenu) {
            closeContextMenu(this._trayMenu);
            this._trayManager.removeMenu(this._trayMenu);
            this._trayMenu.destroy();
            this._trayMenu = null;
            this._trayManager = null;
        }
        this._trayButton = null;
        for (const {actor, parent, index} of this._moved.reverse()) {
            actor.get_parent()?.remove_child(actor);
            if (actor.is_destroyed?.() || parent.is_destroyed?.())
                continue;
            parent.insert_child_at_index(actor, index);
        }
        this._clockContainer?.destroy();
        this._clockContainer = null;
        this._statusGroup?.destroy();
        this._statusGroup = null;
        if (this._rightVertical !== undefined) {
            setBoxVertical(Main.panel._rightBox, this._rightVertical);
            this._rightVertical = undefined;
        }
        this._moved = [];
        if (this._leftVisible !== undefined) {
            Main.panel._leftBox.visible = this._leftVisible;
            this._leftVisible = undefined;
        }
    }

    _queueStatusSync() {
        if (!this._watchingStatus || this._statusSyncId)
            return;
        this._statusSyncId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._statusSyncId = 0;
            this._watchMenus();
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncStatusTones() {
        const root = Main.panel.statusArea.quickSettings;
        if (!root)
            return;
        const visit = actor => {
            if (actor instanceof St.Icon && !this._toneIcons.has(actor)) {
                const update = () => {
                    if (actor._pwlManualTone)
                        return;
                    applyStatusTone(actor, statusToneFor(
                        actor.icon_name || actor.gicon?.get_names?.()[0]));
                };
                this._toneIcons.set(actor, [
                    actor.connect('notify::icon-name', update),
                    actor.connect('notify::gicon', update),
                    actor.connect('destroy', () => this._toneIcons.delete(actor)),
                ]);
                update();
            }
            for (const child of actor.get_children())
                visit(child);
        };
        visit(root);
    }

    _clearStatusTones() {
        for (const [icon, ids] of this._toneIcons) {
            for (const id of ids)
                icon.disconnect(id);
            applyStatusTone(icon, null);
        }
        this._toneIcons.clear();
    }

    _watchMenus() {
        this._syncCompactIndicators();
        this._syncIndicatorGeometry();
        this._syncStatusTones();
        for (const indicator of Object.values(Main.panel.statusArea)) {
            const menu = indicator?.menu;
            if (!menu || this._menuStates.has(menu))
                continue;
            const menuActor = menu.actor;
            this._menuStates.set(menu, {
                actor: menuActor,
                reactive: menuActor.reactive,
                translationY: menuActor.translation_y,
                classes: ['zorin-bottom-popup', 'zorin-popup-light', 'zorin-popup-dark']
                    .filter(name => menuActor.has_style_class_name(name)),
            });
            const actorDestroyId = menuActor.connect('destroy', () => {
                this._menuStates.delete(menu);
                this._menuConnections = this._menuConnections.filter(
                    ([object]) => object !== menuActor);
            });
            this._menuConnections.push([menuActor, actorDestroyId]);
            menu.actor.add_style_class_name('zorin-bottom-popup');
            this._syncPopupTheme(menu);
            menu.actor.reactive = true;

            const pointer = menu._boxPointer;
            if (pointer) {
                const state = this._menuStates.get(menu);
                state.offset = offsetBoxPointer(pointer);
                if (!state.offset)
                    console.warn('Zorin Style Panel: unsupported popup positioning API');
                this._menuSides.push({
                    pointer,
                    side: pointer._userArrowSide,
                });
                pointer._userArrowSide = panelSide(this._settings);
                pointer.updateArrowSide(pointer._userArrowSide);
                const allocationId = pointer.connect(
                    'notify::allocation', () => {
                        if (menu.isOpen)
                            this._queueAlignment(menu);
                    });
                this._menuConnections.push([pointer, allocationId]);
                const styleId = pointer.connect('style-changed',
                    () => this._syncPopupTheme(menu));
                this._menuConnections.push([pointer, styleId]);
                const destroyId = pointer.connect('destroy', () => {
                    this._menuConnections = this._menuConnections.filter(
                        ([object]) => object !== pointer);
                    this._menuSides = this._menuSides.filter(
                        entry => entry.pointer !== pointer);
                });
                this._menuConnections.push([pointer, destroyId]);
            }
            if (menu.box && menu.box !== pointer) {
                const box = menu.box;
                const styleId = box.connect('style-changed',
                    () => this._syncPopupTheme(menu));
                const destroyId = box.connect('destroy', () => {
                    this._menuConnections = this._menuConnections.filter(
                        ([object]) => object !== box);
                });
                this._menuConnections.push([box, styleId], [box, destroyId]);
            }

            const id = menu.connect('open-state-changed', (_menu, isOpen) => {
                this._onMenuOpenState(menu, isOpen);
                this._updateGroupHighlight();
                if (isOpen) {
                    menu.actor.reactive = true;
                    this._syncPopupTheme(menu);
                    this._keepAbovePanel(menu);
                }
            });
            this._menuConnections.push([menu, id]);
        }
    }

    _keepAbovePanel(menu) {
        for (const delay of [0, 32, 120, 240]) {
            let id;
            id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                this._menuTimeouts.delete(id);
                this._alignAbovePanel(menu);
                return GLib.SOURCE_REMOVE;
            });
            this._menuTimeouts.add(id);
        }
    }

    _queueAlignment(menu) {
        const pending = this._allocationTimeouts.get(menu);
        if (pending)
            GLib.source_remove(pending);

        const id = GLib.timeout_add(
            GLib.PRIORITY_HIGH_IDLE, 0, () => {
            this._allocationTimeouts.delete(menu);
            this._alignAbovePanel(menu);
            return GLib.SOURCE_REMOVE;
        });
        this._allocationTimeouts.set(menu, id);
    }

    _alignAbovePanel(menu) {
        if (!menu.isOpen || !this._panel)
            return;

        const popupGap = 12;
        const actor = menu.box ?? menu._boxPointer ?? menu.actor;
        if (!actor?.get_stage())
            return;
        const [x, y] = actor.get_transformed_position();
        const [width, height] = actor.get_transformed_size();
        if (![x, y, width, height].every(Number.isFinite))
            return;
        const pointer = menu._boxPointer;
        if (pointer) {
            pointer._userArrowSide = panelSide(this._settings);
            pointer.updateArrowSide(pointer._userArrowSide);
        }
        const offset = this._getMenuOffset(menu);
        if (!offset)
            return;
        const anchor = this._anchors.get(menu);
        const panel = anchor?.panel ?? this._panel;
        const [panelX, panelY] = panel.get_transformed_position();
        const [panelWidth, panelHeight] = panel.get_transformed_size();
        const baseX = x - menu.actor.translation_x;
        const baseY = y - menu.actor.translation_y;
        const position = this._settings.get_string('panel-position');
        let dx = 0;
        let dy = 0;
        if (position === 'top')
            dy = panelY + panelHeight + popupGap - baseY;
        else if (position === 'left')
            dx = panelX + panelWidth + popupGap - baseX;
        else if (position === 'right')
            dx = panelX - popupGap - (baseX + width);
        else
            dy = panelY - popupGap - (baseY + height);
        const monitor = anchor && Main.layoutManager.monitors[
            Main.layoutManager.findIndexForActor(panel)];
        if (monitor) {
            const clamp = (value, start, length, size) =>
                Math.max(start + 8, Math.min(start + length - size - 8, value));
            if (position === 'left' || position === 'right')
                dy = clamp(anchor.y - height / 2, monitor.y, monitor.height, height) - baseY;
            else
                dx = clamp(anchor.x - width / 2, monitor.x, monitor.width, width) - baseX;
        }
        dx = Math.round(dx);
        dy = Math.round(dy);
        if (dx || dy)
            offset.adjust(dx, dy);
    }

    updatePosition() {
        const position = this._settings.get_string('panel-position');
        const vertical = position === 'left' || position === 'right';
        const side = panelSide(this._settings);
        if (this._trayMenu) {
            closeContextMenu(this._trayMenu);
            this._trayMenu._boxPointer.updateArrowSide(side);
            this._trayButton.child.icon_name = {
                top: 'pan-down-symbolic',
                bottom: 'pan-up-symbolic',
                left: 'pan-end-symbolic',
                right: 'pan-start-symbolic',
            }[position];
        }
        if (this._statusGroup)
            setBoxVertical(this._statusGroup, vertical);
        setBoxVertical(Main.panel._rightBox, vertical);
        if (this._horizontalBluetooth)
            this._horizontalBluetooth.visible = !vertical;
        this._syncIndicatorGeometry();
        if (vertical) {
            this._syncCompactIndicators();
            this._syncIndicatorGeometry();
        } else {
            this._restoreCompactIndicators();
        }
        this._syncStatusTones();
        if (this._clockContainer)
            this._clockContainer.x_align = vertical
                ? Clutter.ActorAlign.CENTER
                : Clutter.ActorAlign.END;
        for (const [menu, state] of this._menuStates) {
            if (menu.isOpen)
                menu.close(0);
            state.offset?.reset();
            if (menu._boxPointer) {
                menu._boxPointer._userArrowSide = panelSide(this._settings);
                menu._boxPointer.updateArrowSide(menu._boxPointer._userArrowSide);
            }
        }
    }

    _syncIndicatorGeometry() {
        const vertical = ['left', 'right'].includes(
            this._settings.get_string('panel-position'));
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        for (const [key, indicator] of Object.entries(Main.panel.statusArea)) {
            if (!indicator?.container ||
                (key !== 'dateMenu' && indicator.container.get_parent() !== Main.panel._rightBox))
                continue;
            if (!this._indicatorGeometry.has(indicator)) {
                const state = {height: indicator.height_set ? indicator.height : -1};
                state.destroyId = indicator.connect('destroy', () =>
                    this._indicatorGeometry.delete(indicator));
                this._indicatorGeometry.set(indicator, state);
            }
            let height = vertical
                ? (key === 'dateMenu' ? 44 : 36)
                : this._settings.get_int('panel-height') - 8;
            const column = vertical && key === 'quickSettings'
                ? this._compact.get(indicator)?.replacement : null;
            if (column?.get_stage()) {
                // Fit the live icon column exactly so rows neither overlap nor float.
                const [, natural] = column.get_preferred_height(-1);
                height = Math.max(height, Math.ceil(natural / scale) + 4);
            }
            const pixels = height * scale;
            if (indicator.height !== pixels)
                indicator.height = pixels;
        }
    }

    _watchCompactNetwork(icon, state) {
        const update = () => {
            if (!state.networkProxy)
                return;
            const nmState = state.networkProxy.get_cached_property('State')?.unpack();
            if (nmState === 70) {
                const primary = state.networkProxy
                    .get_cached_property('PrimaryConnection')?.unpack();
                if (primary && primary !== '/') {
                    try {
                        const active = Gio.DBusProxy.new_for_bus_sync(
                            Gio.BusType.SYSTEM,
                            Gio.DBusProxyFlags.NONE,
                            null,
                            'org.freedesktop.NetworkManager',
                            primary,
                            'org.freedesktop.NetworkManager.Connection.Active',
                            null);
                        const type = active.get_cached_property('Type')?.unpack();
                        icon.icon_name = type === '802-11-wireless'
                            ? 'network-wireless-signal-excellent-symbolic'
                            : type === '802-3-ethernet'
                                ? 'network-wired-symbolic'
                                : 'network-transmit-receive-symbolic';
                        icon.accessible_name = type === '802-11-wireless'
                            ? _('Wireless connected')
                            : _('Network connected');
                        return;
                    } catch {
                        icon.icon_name = 'network-wired-symbolic';
                        return;
                    }
                }
                icon.icon_name = 'network-wired-symbolic';
                icon.accessible_name = _('Network connected');
            } else if (nmState === 50 || nmState === 60) {
                icon.icon_name = 'network-transmit-receive-symbolic';
                icon.accessible_name = _('Network connecting');
            } else {
                icon.icon_name = 'network-offline-symbolic';
                icon.accessible_name = _('Network disconnected');
            }
        };
        try {
            const proxy = Gio.DBusProxy.new_for_bus_sync(
                Gio.BusType.SYSTEM,
                Gio.DBusProxyFlags.NONE,
                null,
                'org.freedesktop.NetworkManager',
                '/org/freedesktop/NetworkManager',
                'org.freedesktop.NetworkManager',
                null);
            state.networkProxy = proxy;
            state.networkSignal = proxy.connect(
                'g-properties-changed', () => update());
            state.networkTimer = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT, 10, () => {
                    update();
                    return GLib.SOURCE_CONTINUE;
                });
            update();
        } catch (error) {
            icon.icon_name = 'network-offline-symbolic';
            icon.accessible_name = _('Network unavailable');
            logError(error, 'Zorin Style Panel: NetworkManager unavailable');
        }
    }

    _watchCompactBluetooth(icon, state) {
        icon._pwlManualTone = true;
        let connected = false;
        const update = () => {
            const powered = state.bluetoothPowered === true;
            icon.icon_name = powered
                ? 'bluetooth-active-symbolic'
                : 'bluetooth-disabled-symbolic';
            applyStatusTone(icon, !powered ? 'off'
                : connected ? 'bluetooth-connected' : 'bluetooth');
            icon.accessible_name = !powered ? _('Bluetooth off')
                : connected ? _('Bluetooth device connected') : _('Bluetooth on');
        };
        const refreshDevices = () => {
            Gio.DBus.system.call('org.bluez', '/',
                'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects',
                null, null, Gio.DBusCallFlags.NONE, -1, null, (bus, result) => {
                    try {
                        const [objects] = bus.call_finish(result).recursiveUnpack();
                        state.bluetoothPowered = false;
                        connected = false;
                        for (const interfaces of Object.values(objects)) {
                            const adapter = interfaces['org.bluez.Adapter1'];
                            if (adapter) {
                                const powered = adapter.Powered;
                                state.bluetoothPowered = powered?.unpack?.() ?? powered ?? false;
                            }
                            const device = interfaces['org.bluez.Device1'];
                            if (device) {
                                const value = device.Connected;
                                if (value?.unpack?.() ?? value ?? false)
                                    connected = true;
                            }
                        }
                    } catch {
                        state.bluetoothPowered = false;
                        connected = false;
                    }
                    update();
                });
        };
        try {
            state.bluetoothDeviceSignal = Gio.DBus.system.signal_subscribe(
                'org.bluez', 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
                null, 'org.bluez.Device1', Gio.DBusSignalFlags.NONE,
                () => refreshDevices());
            state.bluetoothAdapterSignal = Gio.DBus.system.signal_subscribe(
                'org.bluez', 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
                null, 'org.bluez.Adapter1', Gio.DBusSignalFlags.NONE,
                () => refreshDevices());
            state.bluetoothObjectSignal = Gio.DBus.system.signal_subscribe(
                'org.bluez', 'org.freedesktop.DBus.ObjectManager',
                'InterfacesAdded', null, null, Gio.DBusSignalFlags.NONE,
                () => refreshDevices());
            state.bluetoothRemoveSignal = Gio.DBus.system.signal_subscribe(
                'org.bluez', 'org.freedesktop.DBus.ObjectManager',
                'InterfacesRemoved', null, null, Gio.DBusSignalFlags.NONE,
                () => refreshDevices());
            state.bluetoothTimer = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT, 10, () => {
                    refreshDevices();
                    return GLib.SOURCE_CONTINUE;
                });
            update();
            refreshDevices();
        } catch (error) {
            icon.icon_name = 'bluetooth-disabled-symbolic';
            applyStatusTone(icon, 'off');
            icon.accessible_name = _('Bluetooth unavailable');
            logError(error, 'Zorin Style Panel: BlueZ unavailable');
        }
    }

    _disconnectBluetoothState(state) {
        if (!state)
            return;
        if (state.bluetoothTimer) {
            GLib.source_remove(state.bluetoothTimer);
            state.bluetoothTimer = 0;
        }
        for (const key of [
            'bluetoothDeviceSignal',
            'bluetoothAdapterSignal',
            'bluetoothObjectSignal',
            'bluetoothRemoveSignal',
        ]) {
            if (state[key]) {
                Gio.DBus.system.signal_unsubscribe(state[key]);
                state[key] = 0;
            }
        }
        if (state.bluetoothProxy && state.bluetoothSignal)
            state.bluetoothProxy.disconnect(state.bluetoothSignal);
        state.bluetoothProxy = null;
        state.bluetoothSignal = 0;
    }

    _watchCompactBattery(icon, label, state) {
        const update = () => {
            if (!state.batteryProxy)
                return;
            const percentageVariant = state.batteryProxy
                .get_cached_property('Percentage');
            const stateVariant = state.batteryProxy
                .get_cached_property('State');
            const percentage = percentageVariant?.unpack();
            const batteryState = stateVariant?.unpack();
            if (!Number.isFinite(percentage))
                return;
            const level = Math.min(100, Math.max(0,
                Math.round(percentage / 10) * 10));
            const charging = batteryState === 1 || batteryState === 5;
            icon.gicon = null;
            icon.icon_name = `battery-level-${level}${charging ? '-charging' : ''}-symbolic`;
            icon.accessible_name = charging
                ? `Charging ${Math.round(percentage)} percent`
                : `${Math.round(percentage)} percent`;
            if (label)
                label.text = `${Math.round(percentage)}%`;
        };
        try {
            const proxy = Gio.DBusProxy.new_for_bus_sync(
                Gio.BusType.SYSTEM,
                Gio.DBusProxyFlags.NONE,
                null,
                'org.freedesktop.UPower',
                '/org/freedesktop/UPower/devices/DisplayDevice',
                'org.freedesktop.UPower.Device',
                null);
            state.batteryProxy = proxy;
            state.batterySignal = proxy.connect(
                'g-properties-changed', () => update());
            state.batteryTimer = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT, 15, () => {
                    update();
                    return GLib.SOURCE_CONTINUE;
                });
            update();
        } catch (error) {
            logError(error, 'Zorin Style Panel: battery status unavailable');
        }
    }

    _syncCompactIndicators() {
        if (!['left', 'right'].includes(this._settings.get_string('panel-position')))
            return;
        const indicators = Object.entries(Main.panel.statusArea);
        for (const [key, indicator] of indicators) {
            if (!indicator?.container || this._compact.has(indicator))
                continue;
            if (indicator !== Main.panel.statusArea.dateMenu &&
                indicator.container.get_parent() !== Main.panel._rightBox)
                continue;
            const children = indicator.get_children();
            if (!children.length)
                continue;
            // Hide only the auxiliary parent; Shell still owns each child's visibility.
            const state = {
                children: new Map(),
                originals: new St.BoxLayout({visible: false}),
                bindings: [],
                wrapper: new St.BoxLayout({
                    style_class: 'zorin-compact-indicator',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                }),
            };
            state.wrapper.add_child(state.originals);
            for (const child of children) {
                const childState = {};
                childState.destroyId = child.connect('destroy', () =>
                    state.children.delete(child));
                state.children.set(child, childState);
                indicator.remove_child(child);
                state.originals.add_child(child);
            }
            if (key === 'dateMenu') {
                state.replacement = new St.BoxLayout({
                    ...boxLayoutProps(true),
                    x_expand: true,
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                const time = new St.Label({
                    style_class: 'zorin-compact-clock',
                    x_align: Clutter.ActorAlign.CENTER,
                });
                const date = new St.Label({
                    style_class: 'zorin-compact-date',
                    x_align: Clutter.ActorAlign.CENTER,
                });
                state.replacement.add_child(time);
                state.replacement.add_child(date);
                const clockSettings = getDesktopSettings();
                const updateClock = () => {
                    const now = GLib.DateTime.new_now_local();
                    time.text = now.format(clockSettings.get_string('clock-format') === '12h'
                        ? '%l:%M' : '%H:%M').trim();
                    date.text = now.format('%d/%m');
                };
                updateClock();
                state.clockSignal = clockSettings.connect('changed::clock-format', updateClock);
                state.clockSettings = clockSettings;
                state.clockTimer = GLib.timeout_add_seconds(
                    GLib.PRIORITY_DEFAULT, 15, () => {
                        updateClock();
                        return GLib.SOURCE_CONTINUE;
                    });
            } else {
                if (key === 'quickSettings') {
                    const icons = [];
                    const collectStatusIcons = (actor, root = false) => {
                        if (!root && !actor.visible)
                            return;
                        if (actor instanceof St.Icon && (actor.gicon || actor.icon_name))
                            icons.push(actor);
                        for (const child of actor.get_children())
                            collectStatusIcons(child);
                    };
                    for (const child of children)
                        collectStatusIcons(child, true);
                    state.originals.visible = false;
                    state.originals.style = '';
                    state.replacement = new St.BoxLayout({
                        ...boxLayoutProps(true),
                        style_class: 'zorin-compact-status-column',
                        x_expand: true,
                        y_expand: true,
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    const namesFor = source => [
                        source.icon_name ?? '',
                        ...(source.gicon?.get_names?.() ?? []),
                    ].filter(Boolean).join(' ').toLocaleLowerCase();
                    const byRole = role => {
                        const namesRole = source => {
                            const names = namesFor(source);
                            if (role === 'network')
                                return /network|wifi|wireless|wired|vpn/.test(names);
                            if (role === 'volume')
                                return /audio-volume|microphone/.test(names);
                            if (role === 'battery')
                                return /battery|power/.test(names);
                            if (role === 'bluetooth')
                                return /bluetooth/.test(names);
                            return false;
                        };
                        return icons.find(namesRole);
                    };
                    const copyLiveIcon = (source, fallback, size = 16) => {
                        const copy = new St.Icon({
                            icon_name: fallback,
                            icon_size: size,
                            x_align: Clutter.ActorAlign.CENTER,
                            y_align: Clutter.ActorAlign.CENTER,
                        });
                        if (source) {
                            for (const property of ['gicon', 'icon-name', 'visible']) {
                                state.bindings.push(source.bind_property(property,
                                    copy, property, GObject.BindingFlags.SYNC_CREATE));
                            }
                        }
                        return copy;
                    };
                    const network = copyLiveIcon(
                        byRole('network'), 'network-offline-symbolic');
                    const volume = copyLiveIcon(
                        byRole('volume'), 'audio-volume-high-symbolic');
                    const batteryRow = new St.BoxLayout({
                        style_class: 'zorin-battery-indicator',
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                        ...boxLayoutProps(true),
                    });
                    const battery = copyLiveIcon(
                        byRole('battery'), 'battery-full-symbolic', 16);
                    const batteryLabel = new St.Label({
                        style_class: 'zorin-battery-label',
                        text: '',
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    batteryRow.add_child(battery);
                    batteryRow.add_child(batteryLabel);
                    const bluetooth = copyLiveIcon(
                        byRole('bluetooth'), 'bluetooth-disabled-symbolic');
                    this._watchCompactNetwork(network, state);
                    this._watchCompactBattery(battery, batteryLabel, state);
                    this._watchCompactBluetooth(bluetooth, state);
                    // Bottom-to-top reading keeps the horizontal Quick Settings order.
                    for (const item of [batteryRow, volume, bluetooth, network])
                        state.replacement.add_child(item);
                } else {
                    const icon = indicator.container?.get_first_child?.() ||
                        children.find(child => child instanceof St.Icon) || null;
                    const iconName = key.startsWith('sysmonitor@')
                        ? 'utilities-system-monitor-symbolic'
                        : icon?.icon_name || 'application-x-executable-symbolic';
                    state.replacement = new St.Icon({
                        icon_name: iconName,
                        icon_size: 16,
                        x_expand: true,
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    if (icon && !key.startsWith('sysmonitor@')) {
                        for (const property of ['gicon', 'icon-name']) {
                            state.bindings.push(icon.bind_property(property,
                                state.replacement, property, GObject.BindingFlags.SYNC_CREATE));
                        }
                    }
                }
            }
            state.wrapper.add_child(state.replacement);
            indicator.add_child(state.wrapper);
            state.destroyId = indicator.connect('destroy', () => {
                if (state.clockTimer)
                    GLib.source_remove(state.clockTimer);
                if (state.clockSignal)
                    state.clockSettings.disconnect(state.clockSignal);
                if (state.batteryTimer)
                    GLib.source_remove(state.batteryTimer);
                if (state.batteryProxy && state.batterySignal)
                    state.batteryProxy.disconnect(state.batterySignal);
                if (state.networkTimer)
                    GLib.source_remove(state.networkTimer);
                if (state.networkProxy && state.networkSignal)
                    state.networkProxy.disconnect(state.networkSignal);
                this._disconnectBluetoothState(state);
                state.batteryProxy = null;
                state.networkProxy = null;
                this._compact.delete(indicator);
            });
            this._compact.set(indicator, state);
        }
    }

    _restoreCompactIndicators() {
        for (const [indicator, state] of this._compact) {
            indicator.disconnect(state.destroyId);
            if (state.clockTimer)
                GLib.source_remove(state.clockTimer);
            if (state.clockSignal)
                state.clockSettings.disconnect(state.clockSignal);
            if (state.batteryTimer)
                GLib.source_remove(state.batteryTimer);
            if (state.batteryProxy && state.batterySignal)
                state.batteryProxy.disconnect(state.batterySignal);
            if (state.networkTimer)
                GLib.source_remove(state.networkTimer);
            if (state.networkProxy && state.networkSignal)
                state.networkProxy.disconnect(state.networkSignal);
            this._disconnectBluetoothState(state);
            for (const binding of state.bindings)
                binding?.unbind();
            indicator.remove_child(state.wrapper);
            if (state.replacement !== state.originals)
                state.replacement.destroy();
            for (const [child, childState] of state.children) {
                child.disconnect(childState.destroyId);
                if (child.get_parent() === state.originals)
                    state.originals.remove_child(child);
                indicator.add_child(child);
            }
            state.wrapper.destroy();
        }
        this._compact.clear();
    }

    _syncPopupTheme(changedMenu = null) {
        const menus = changedMenu
            ? [changedMenu]
            : [...this._menuStates.keys()];
        for (const menu of menus.filter(Boolean)) {
            const pointer = menu._boxPointer;
            let dark = getPalette(this._settings).dark;
            if (pointer?.get_stage()) {
                let color = menu.box?.get_theme_node().get_background_color();
                if (!color || color.alpha === 0) {
                    const [found, arrowColor] = pointer.get_theme_node()
                        .lookup_color('-arrow-background-color', false);
                    color = found ? arrowColor : null;
                }
                if (color && color.alpha > 0)
                    dark = isDarkColor(color);
            }
            const selected = dark ? 'zorin-popup-dark' : 'zorin-popup-light';
            const other = dark ? 'zorin-popup-light' : 'zorin-popup-dark';
            if (!menu.actor.has_style_class_name(selected)) {
                menu.actor.remove_style_class_name(other);
                menu.actor.add_style_class_name(selected);
            }
        }
    }

    updateTheme() {
        this._syncPopupTheme();
        this._updateGroupHighlight();
    }

    _updateGroupHighlight() {
        const group = this._statusGroup;
        if (!group)
            return;
        const focus = global.stage.get_key_focus();
        const highlighted = group.hover || (focus && group.contains(focus)) ||
            this.hasOpenMenu();
        const accent = getSystemAccent() ?? getPalette(this._settings).text;
        group.style = `spacing: ${this._settings.get_int('status-spacing')}px; ` +
            `background-color: ${withAlpha(accent, highlighted ? 0.18 : 0.05)};`;
    }
}
