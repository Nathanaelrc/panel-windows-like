import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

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
export function addStrutChrome(actor) {
    Main.layoutManager.addChrome(actor, {
        affectsStruts: true,
        affectsInputRegion: false,
        trackFullscreen: true,
    });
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

export function snap(value) {
    return Math.round(value);
}

export function setChromeStruts(actor, enabled) {
    const layout = Main.layoutManager;
    layout.untrackChrome(actor);
    layout.trackChrome(actor, {
        affectsStruts: enabled,
        trackFullscreen: true,
    });
}
