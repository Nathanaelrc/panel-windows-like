import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getDesktopSettings, getPalette, isDarkColor} from './appearance.js';
import {
    boxLayoutProps, getBoxVertical, offsetBoxPointer, panelSide,
    setBoxVertical, watchActorChildren,
} from './compat.js';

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
        this._menuFixes = new Set();
        this._menuStates = new Map();
        this._menuTimeouts = new Set();
        this._allocationTimeouts = new Map();
        this._compact = new Map();
        this._indicatorGeometry = new Map();
        this._statusWatchSignals = [];
        this._statusSyncId = 0;
        this._watchingStatus = false;
    }

    enable() {
        this._menuSides = [];
        this._leftVisible = Main.panel._leftBox.visible;
        this._rightVertical = getBoxVertical(Main.panel._rightBox);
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
            this._container.add_child(actor);
        }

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
        this._container.add_child(this._clockContainer);
        Main.panel._leftBox?.hide();
        Main.panel._rightBox.y_expand = true;
        Main.panel._rightBox.y_align = Clutter.ActorAlign.CENTER;
        Main.panel._rightBox?.show();
        this.updatePosition();
        this._watchMenus();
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
        return [...this._menuStates.keys()].some(menu => menu.isOpen);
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
        this._menuFixes.clear();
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
        for (const {actor, parent, index} of this._moved.reverse()) {
            actor.get_parent()?.remove_child(actor);
            if (actor.is_destroyed?.() || parent.is_destroyed?.())
                continue;
            parent.insert_child_at_index(actor, index);
        }
        this._clockContainer?.destroy();
        this._clockContainer = null;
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

    _watchMenus() {
        this._syncIndicatorGeometry();
        this._syncCompactIndicators();
        for (const indicator of Object.values(Main.panel.statusArea)) {
            const menu = indicator?.menu;
            if (!menu || this._menuFixes.has(menu))
                continue;
            this._menuFixes.add(menu);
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
                this._menuFixes.delete(menu);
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
        const offset = this._menuStates.get(menu)?.offset;
        if (!offset)
            return;
        const [panelX, panelY] = this._panel.get_transformed_position();
        const [panelWidth, panelHeight] = this._panel.get_transformed_size();
        const baseX = x - menu.actor.translation_x;
        const baseY = y - menu.actor.translation_y;
        const position = this._settings.get_string('panel-position');
        let dx = 0;
        let dy = 0;
        if (position === 'top')
            dy = panelY + panelHeight + 8 - baseY;
        else if (position === 'left')
            dx = panelX + panelWidth + 8 - baseX;
        else if (position === 'right')
            dx = panelX - 8 - (baseX + width);
        else
            dy = panelY - 8 - (baseY + height);
        dx = Math.round(dx);
        dy = Math.round(dy);
        if (dx || dy)
            offset.adjust(dx, dy);
    }

    updatePosition() {
        const position = this._settings.get_string('panel-position');
        const vertical = position === 'left' || position === 'right';
        setBoxVertical(Main.panel._rightBox, vertical);
        this._syncIndicatorGeometry();
        if (vertical)
            this._syncCompactIndicators();
        else
            this._restoreCompactIndicators();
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
            const height = vertical
                ? (key === 'dateMenu' ? 44 : 36)
                : this._settings.get_int('panel-height') - 8;
            const pixels = height * scale;
            if (indicator.height !== pixels)
                indicator.height = pixels;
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
                const icons = [];
                const collectIcons = (actor, root = false) => {
                    if (!root && !actor.visible)
                        return;
                    if (actor instanceof St.Icon && (actor.gicon || actor.icon_name))
                        icons.push(actor);
                    for (const child of actor.get_children())
                        collectIcons(child);
                };
                for (const child of children)
                    collectIcons(child, true);
                const copyIcon = (source, size) => {
                    const copy = new St.Icon({icon_size: size});
                    for (const property of ['gicon', 'icon-name', 'visible']) {
                        state.bindings.push(source.bind_property(property,
                            copy, property, GObject.BindingFlags.SYNC_CREATE));
                    }
                    return copy;
                };
                const icon = icons[0];
                const iconName = key.startsWith('sysmonitor@')
                        ? 'utilities-system-monitor-symbolic'
                        : icon?.icon_name || 'application-x-executable-symbolic';
                state.replacement = new St.Icon({
                    icon_name: key === 'quickSettings'
                        ? 'preferences-system-symbolic' : iconName,
                    icon_size: 20,
                    x_expand: true,
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (icon && key !== 'quickSettings' && !key.startsWith('sysmonitor@')) {
                    for (const property of ['gicon', 'icon-name']) {
                        state.bindings.push(icon.bind_property(property,
                            state.replacement, property, GObject.BindingFlags.SYNC_CREATE));
                    }
                }
                if (key === 'quickSettings' && icons.length) {
                    state.replacement.destroy();
                    state.replacement = new St.BoxLayout({
                        ...boxLayoutProps(true),
                        style_class: 'zorin-compact-system-grid',
                        x_expand: true,
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    for (let i = 0; i < Math.min(icons.length, 4); i += 2) {
                        const row = new St.BoxLayout({
                            style_class: 'zorin-compact-system-row',
                            x_align: Clutter.ActorAlign.CENTER,
                        });
                        for (const source of icons.slice(i, i + 2))
                            row.add_child(copyIcon(source, 16));
                        state.replacement.add_child(row);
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
            for (const binding of state.bindings)
                binding.unbind();
            indicator.remove_child(state.wrapper);
            state.replacement.destroy();
            for (const [child, childState] of state.children) {
                child.disconnect(childState.destroyId);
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
    }
}
