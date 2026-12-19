import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getPalette, isDarkColor} from './appearance.js';
import {offsetBoxPointer, panelSide} from './compat.js';

// These boxes belong to Panel's internal layout. Reparenting existing actors
// preserves extension indicators and their menus; verify box names in Shell 45-51.
export class StatusAreaManager {
    constructor(container, panel, settings) {
        this._container = container;
        this._panel = panel;
        this._settings = settings;
        this._moved = [];
        this._menuConnections = [];
        this._menuFixes = new Set();
        this._menuStates = new Map();
        this._menuTimeouts = new Set();
        this._allocationTimeouts = new Map();
    }

    enable() {
        this._menuSides = [];
        this._leftVisible = Main.panel._leftBox.visible;
        this._rightVertical = Main.panel._rightBox.vertical;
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
        this._menuWatchId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT_IDLE, 500, () => {
                this._watchMenus();
                return GLib.SOURCE_CONTINUE;
            });
        this._themeSignal = this._settings.connect('changed', () => {
            this._syncPopupTheme();
        });
    }

    hasOpenMenu() {
        return [...this._menuStates.keys()].some(menu => menu.isOpen);
    }

    disable() {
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
        Main.panel._rightBox.vertical = this._rightVertical;
        this._moved = [];
        if (this._leftVisible !== undefined) {
            Main.panel._leftBox.visible = this._leftVisible;
            this._leftVisible = undefined;
        }
    }

    _watchMenus() {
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
        Main.panel._rightBox.vertical = vertical;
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
