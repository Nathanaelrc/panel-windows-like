import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

import {pixelOffset} from './pixelGrid.js';

export const SHELL_MAJOR = parseInt(Config.PACKAGE_VERSION.split('.')[0], 10);

export function openContextMenu(menu, manager, event = null) {
    if (SHELL_MAJOR >= 51)
        menu.open({triggerEvent: event, animate: false});
    else
        menu.open(BoxPointer.PopupAnimation.NONE);
    manager.ignoreRelease?.();
}

export function closeContextMenu(menu) {
    menu.close(SHELL_MAJOR >= 51 ? {animate: false} : BoxPointer.PopupAnimation.NONE);
}

export function isContextMenuKey(event) {
    const key = event.get_key_symbol();
    return key === Clutter.KEY_Menu ||
        (key === Clutter.KEY_F10 && (event.get_state() & Clutter.ModifierType.SHIFT_MASK) !== 0);
}

export function boxLayoutProps(vertical = false) {
    if ('orientation' in St.BoxLayout.prototype) {
        return {orientation: vertical
            ? Clutter.Orientation.VERTICAL : Clutter.Orientation.HORIZONTAL};
    }
    return {vertical};
}

export function setBoxVertical(box, vertical) {
    Object.assign(box, boxLayoutProps(vertical));
}

export function getBoxVertical(box) {
    return 'orientation' in box
        ? box.orientation === Clutter.Orientation.VERTICAL : box.vertical;
}

export function setScrollChild(scroll, child) {
    if (typeof scroll.set_child === 'function')
        scroll.set_child(child);
    else
        scroll.add_child(child);
}

export function scheduleBeforeRedraw(callback) {
    return global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, callback);
}

export function cancelBeforeRedraw(id) {
    global.compositor.get_laters().remove(id);
}

// Shell 45-51 keeps these chrome methods, but their parameter set is internal.
// Recheck LayoutManager.trackChrome() in Looking Glass/source after Shell updates.
export function setStockPanelStruts(enabled) {
    const layout = Main.layoutManager;
    layout.untrackChrome(layout.panelBox);
    layout.trackChrome(layout.panelBox, {
        affectsStruts: enabled,
        trackFullscreen: true,
    });
}

export function addPanelChrome(actor, affectsStruts = true) {
    Main.layoutManager.addChrome(actor, {
        affectsStruts,
        trackFullscreen: true,
    });
}

// Invisible actor that reserves the screen edge. Shell only emits struts for
// chrome touching a monitor edge, so a floating panel needs this companion.
// Shell 50 removed input regions along with the affectsInputRegion parameter;
// passing it there makes Params.parse() throw "Unrecognized parameter".
export function addStrutChrome(actor) {
    const params = {
        affectsStruts: true,
        trackFullscreen: true,
    };
    if (SHELL_MAJOR < 50)
        params.affectsInputRegion = false;
    Main.layoutManager.addChrome(actor, params);
}

export function removeActor(actor) {
    if (actor?.get_parent() === Main.layoutManager.uiGroup)
        Main.layoutManager.removeChrome(actor);
    else
        actor?.destroy();
}

export function getScaleFactor() {
    return St.ThemeContext.get_for_stage(global.stage).scale_factor;
}

// Fractional monitor scale (e.g. 1.25); St's scale_factor only reports integers.
export function getMonitorScale(index = null) {
    const monitor = index ?? Main.layoutManager.primaryIndex;
    if (monitor === null || monitor < 0 ||
        typeof global.display.get_monitor_scale !== 'function')
        return getScaleFactor();
    return global.display.get_monitor_scale(monitor) || getScaleFactor();
}

function monitorAt(x, y) {
    return Main.layoutManager.monitors.find(monitor =>
        x >= monitor.x && x < monitor.x + monitor.width &&
        y >= monitor.y && y < monitor.y + monitor.height) ??
        Main.layoutManager.primaryMonitor;
}

// Shifts an actor so it paints on whole physical pixels; at fractional scales
// half-pixel origins make icon textures blurry.
export function alignToPixelGrid(actor) {
    if (!actor?.get_stage())
        return;
    const [x, y] = actor.get_transformed_position();
    if (!Number.isFinite(x) || !Number.isFinite(y))
        return;
    const monitor = monitorAt(x, y);
    if (!monitor)
        return;
    const scale = getMonitorScale(monitor.index);
    const tx = pixelOffset(x - actor.translation_x - monitor.x, scale);
    const ty = pixelOffset(y - actor.translation_y - monitor.y, scale);
    if (Math.abs(actor.translation_x - tx) > 1e-4)
        actor.translation_x = tx;
    if (Math.abs(actor.translation_y - ty) > 1e-4)
        actor.translation_y = ty;
}

// Realigns `actor` whenever `anchor` (an ancestor that moves) is reallocated.
export function watchPixelGrid(actor, anchor = actor) {
    let laterId = 0;
    anchor.connect('notify::allocation', () => {
        if (laterId)
            return;
        laterId = scheduleBeforeRedraw(() => {
            laterId = 0;
            alignToPixelGrid(actor);
            return false;
        });
    });
    anchor.connect('destroy', () => {
        if (laterId)
            cancelBeforeRedraw(laterId);
        laterId = 0;
    });
}

export function getTaskWindows(app, settings, monitorIndex = null) {
    const monitor = monitorIndex ?? Main.layoutManager.primaryMonitor?.index;
    const monitorOnly = settings.get_boolean('current-monitor-only');
    return app.get_windows().filter(window =>
        window.get_window_type() === Meta.WindowType.NORMAL &&
        !window.is_skip_taskbar() &&
        (!monitorOnly || window.get_monitor() === monitor));
}

export function watchActorChildren(actor, callback) {
    const signals = [
        ['child-added', 'child-removed'],
        ['actor-added', 'actor-removed'],
    ].find(names => names.every(name =>
        GObject.signal_lookup(name, actor.constructor.$gtype)));
    if (!signals)
        throw new Error('Unsupported Clutter child-change signals');
    return signals.map(name => [actor, actor.connect(name, callback)]);
}

export function snap(value) {
    return Math.round(value);
}

// BoxPointer animates translation_y itself. Adjust its allocation instead so
// the normal open/close animation never overwrites the panel alignment.
// _reposition is internal; verify its signature on each supported Shell.
export function offsetBoxPointer(pointer) {
    if (typeof pointer?._reposition !== 'function')
        return null;

    const original = pointer._reposition;
    const originalClose = pointer.close;
    let offsetX = 0;
    let offsetY = 0;
    const reposition = function (box) {
        original.call(this, box);
        box.set_origin(box.x1 + offsetX, box.y1 + offsetY);
    };
    pointer._reposition = reposition;
    const close = function (animate, onComplete) {
        return originalClose.call(
            this, animate & ~BoxPointer.PopupAnimation.SLIDE, onComplete);
    };
    pointer.close = close;
    return {
        adjust(dx, dy) {
            offsetX += dx;
            offsetY += dy;
            pointer.queue_relayout();
        },
        reset() {
            offsetX = 0;
            offsetY = 0;
            pointer.queue_relayout();
        },
        restore() {
            if (pointer._reposition === reposition) {
                pointer._reposition = original;
                pointer.queue_relayout();
            }
            if (pointer.close === close)
                pointer.close = originalClose;
        },
    };
}

export function panelSide(settings) {
    return {
        bottom: St.Side.BOTTOM,
        top: St.Side.TOP,
        left: St.Side.LEFT,
        right: St.Side.RIGHT,
    }[settings.get_string('panel-position')];
}

export function setChromeStruts(actor, enabled) {
    const layout = Main.layoutManager;
    layout.untrackChrome(actor);
    layout.trackChrome(actor, {
        affectsStruts: enabled,
        trackFullscreen: true,
    });
}
