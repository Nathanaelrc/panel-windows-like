import Meta from 'gi://Meta';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {TaskbarManager} from '../taskbar.js';
import {WindowPreviewManager} from '../windowPreview.js';
import {applyStylePreset, STYLE_PRESETS} from '../stylePresets.js';
import {StatusAreaManager} from '../statusArea.js';
import {getBoxVertical} from '../compat.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

export async function run(panel) {
    const settings = panel._settings;
    const originalOrientation = getBoxVertical(Main.panel._rightBox);
    new StatusAreaManager(panel._statusContainer, panel._panel, settings).disable();
    assert(getBoxVertical(Main.panel._rightBox) === originalOrientation,
        'Disabling a status area before enable changed the stock panel');
    const keys = ['group-windows', 'show-window-titles', 'current-monitor-only'];
    const original = keys.map(key => settings.get_value(key));
    const container = new St.BoxLayout();
    const tasks = new TaskbarManager(container, container, settings, 0);
    try {
        settings.set_boolean('group-windows', false);
        settings.set_boolean('show-window-titles', true);
        settings.set_boolean('current-monitor-only', true);
        const makeWindow = monitor => ({
            focused: false,
            title: 'Window',
            get_monitor: () => monitor,
            get_window_type: () => Meta.WindowType.NORMAL,
            is_skip_taskbar: () => false,
            get_compositor_private: () => ({}),
            is_override_redirect: () => false,
            has_focus() { return this.focused; },
            get_title() { return this.title; },
            set_icon_geometry() {},
        });
        const first = makeWindow(0);
        const second = makeWindow(0);
        const otherMonitor = makeWindow(1);
        const makeApp = (id, windows) => ({
            get_id: () => id,
            get_name: () => id,
            get_windows: () => windows,
            create_icon_texture: size => new St.Icon({
                icon_name: 'utilities-terminal-symbolic', icon_size: size,
            }),
        });
        const app = makeApp('panel-test-a.desktop', [first, otherMonitor]);
        const other = makeApp('panel-test-b.desktop', [second]);
        tasks._appSystem = {get_running: () => []};
        tasks._favorites = {getFavorites: () => [app, other]};
        tasks._refresh();
        const initial = container.get_children();
        tasks._refresh();
        assert(container.get_children().every((button, i) => button === initial[i]),
            'Unchanged tasks were rebuilt');
        first.focused = true;
        tasks._refresh();
        assert(container.get_children()[0] === initial[0] && initial[0].checked,
            'Focus must update the existing task');
        assert(initial[0]._zorinIndicators.get_first_child().has_style_class_name('active'),
            'Focus did not update the window indicator');
        first.title = 'Renamed window';
        tasks._refresh();
        assert(container.get_children()[0] !== initial[0] &&
            container.get_children()[1] === initial[1],
        'A title change rebuilt unaffected tasks');
        const beforeBadge = container.get_children();
        tasks._launcherEntries.set(other.get_id(), {countVisible: true, count: 2});
        tasks._refresh();
        assert(container.get_children()[0] === beforeBadge[0] &&
            container.get_children()[1] !== beforeBadge[1],
        'A badge change rebuilt unaffected tasks');

        const previews = new WindowPreviewManager(container, settings, 0);
        assert(previews._getWindows(app).length === 1 &&
            previews._getWindows(app)[0] === first,
        'Previews include windows from another monitor');
        const secondary = new WindowPreviewManager(container, settings, 1);
        assert(secondary._getWindows(app)[0] === otherMonitor &&
            secondary._getWindows(app).length === 1,
        'Secondary previews ignore their panel monitor');
        settings.set_boolean('current-monitor-only', false);
        assert(previews._getWindows(app).length === 2 &&
            tasks._getWindows(app).length === 2,
        'Disabling the monitor filter did not restore all windows');
        previews.destroy();
        secondary.destroy();
    } finally {
        tasks.disable();
        container.destroy();
        keys.forEach((key, i) => settings.set_value(key, original[i]));
    }

    const menu = panel._applicationsMenu;
    const appSystem = menu._appSystem;
    const category = menu._selectedCategory;
    let reads = 0;
    try {
        menu._appSystem = {
            get_installed: () => {
                reads++;
                return appSystem.get_installed();
            },
        };
        menu._installedApps = null;
        menu._categoryCache.clear();
        menu._renderedApps = null;
        menu._selectedCategory = ['All applications', null];
        menu._refreshApplications();
        const rows = menu._appList.get_children();
        menu._refreshApplications();
        assert(reads === 1 && menu._appList.get_children().every((row, i) => row === rows[i]),
            'Repeated menu refresh rebuilt rows or reread the application catalog');
        appSystem.emit('installed-changed');
        assert(reads === 2 && menu._appList.get_first_child() !== rows[0],
            'Installing applications did not invalidate the menu cache');
    } finally {
        menu._appSystem = appSystem;
        menu._selectedCategory = category;
        menu._renderedApps = null;
        menu._refreshApplications();
    }

    const position = settings.get_string('panel-position');
    const indicator = new PanelMenu.Button(0, 'Panel test indicator');
    indicator.add_child(new St.Icon({icon_name: 'utilities-terminal-symbolic'}));
    const wait = () => new Promise(resolve => {
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            resolve();
            return GLib.SOURCE_REMOVE;
        });
    });
    try {
        settings.set_string('panel-position', 'left');
        Main.panel.addToStatusArea('panel-performance-test', indicator);
        await wait();
        assert(panel._statusArea._compact.has(indicator) &&
            panel._statusArea._menuStates.has(indicator.menu),
        'A newly added indicator was not tracked promptly');
    } finally {
        indicator.destroy();
        settings.set_string('panel-position', position);
    }
    await wait();
    assert(!panel._statusArea._compact.has(indicator) &&
        !panel._statusArea._indicatorGeometry.has(indicator),
    'A removed indicator remains tracked');

    const layout = STYLE_PRESETS.macOS;
    const layoutKeys = [...Object.keys(layout), 'panel-position'];
    const savedLayout = layoutKeys.map(key => settings.get_value(key));
    const favorites = panel._taskbar._favorites;
    try {
        panel._taskbar._favorites = {getFavorites: () => [0, 1, 2].map(index => ({
            get_id: () => `panel-layout-${index}.desktop`,
            get_name: () => `Layout ${index}`,
            get_windows: () => [],
            create_icon_texture: size => new St.Icon({
                icon_name: 'utilities-terminal-symbolic', icon_size: size,
            }),
        }))};
        applyStylePreset(settings, STYLE_PRESETS['Windows 11']);
        await wait();
        applyStylePreset(settings, layout);
        for (const edge of ['bottom', 'left', 'top', 'right', 'bottom']) {
            settings.set_string('panel-position', edge);
            await wait();
            await wait();
            for (const actor of [panel._launcher, ...panel._taskContainer.get_children(),
                Main.panel.statusArea.dateMenu, Main.panel.statusArea.quickSettings]) {
                const [x, y] = actor.get_transformed_position();
                const [width, height] = actor.get_transformed_size();
                assert(actor.mapped && x >= panel._panel.x && y >= panel._panel.y &&
                    x + width <= panel._panel.x + panel._panel.width &&
                    y + height <= panel._panel.y + panel._panel.height,
                `macOS control outside the ${edge} panel`);
            }
            if (['left', 'right'].includes(edge))
                continue;
            const buttons = panel._taskContainer.get_children();
            const [firstX] = buttons[0].get_transformed_position();
            const last = buttons[buttons.length - 1];
            const [lastX] = last.get_transformed_position();
            const [lastWidth] = last.get_transformed_size();
            const [launcherX] = panel._launcher.get_transformed_position();
            const [launcherWidth] = panel._launcher.get_transformed_size();
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            const tolerance = 3 * scale;
            const groupEnd = lastX + lastWidth;
            const groupCenter = (launcherX + groupEnd) / 2;
            const siblings = panel._panel.get_children();
            const next = siblings.slice(siblings.indexOf(panel._taskTrailing) + 1)
                .find(actor => actor.visible);
            const leftLimit = panel._panel.x + panel._taskLeading.x;
            const rightLimit = (next?.get_transformed_position()[0] ??
                panel._panel.x + panel._panel.width) - settings.get_int('panel-spacing') * scale;
            assert(Math.abs(groupCenter - (panel._panel.x + panel._panel.width / 2)) <= tolerance ||
                Math.abs(launcherX - leftLimit) <= tolerance ||
                Math.abs(groupEnd - rightLimit) <= tolerance,
            `macOS group at ${edge}: start=${launcherX}, end=${groupEnd}, ` +
                `center=${groupCenter}, panel=${panel._panel.x}/${panel._panel.width}, ` +
                `limits=${leftLimit}/${rightLimit}, viewport=${panel._taskViewport.x}/` +
                `${panel._taskViewport.width}/${panel._taskViewport.translation_x}, ` +
                `buttons=${buttons.length}, scale=${scale}`);
            assert(firstX - launcherX - launcherWidth <=
                settings.get_int('panel-spacing') *
                    St.ThemeContext.get_for_stage(global.stage).scale_factor + 3,
            'macOS launcher is separated from the centered icons');
        }
    } finally {
        panel._taskbar._favorites = favorites;
        layoutKeys.forEach((key, i) => settings.set_value(key, savedLayout[i]));
    }
    await wait();

    const appearance = settings.get_value('appearance-mode');
    const menuWidth = settings.get_value('menu-width');
    const menuHeight = settings.get_value('menu-height');
    const lockdown = new Gio.Settings({schema_id: 'org.gnome.desktop.lockdown'});
    const logoutDisabled = lockdown.get_value('disable-log-out');
    const alwaysLogout = global.settings.get_value('always-show-log-out');
    const runPowerAction = menu._runPowerAction;
    const english = ['Suspend', 'Restart…', 'Power Off…', 'Log Out…'];
    const spanish = ['Suspender', 'Reiniciar…', 'Apagar…', 'Cerrar sesión…'];
    const labels = GLib.getenv('TEST_LANGUAGE') === 'es' ? spanish : english;
    try {
        settings.set_int('menu-width', 560);
        settings.set_int('menu-height', 360);
        global.settings.set_boolean('always-show-log-out', true);
        lockdown.set_boolean('disable-log-out', false);
        menu.open();
        await wait();
        assert(menu._powerButtons.length === 4, 'Direct power controls are missing');
        for (const [index, {button}] of menu._powerButtons.entries()) {
            const content = button.get_child();
            assert(content.get_first_child() instanceof St.Icon &&
                content.get_last_child().text === labels[index],
            `Power control label ${content.get_last_child().text} must be ${labels[index]}`);
        }
        const logout = menu._powerButtons.find(item => item.capability === 'canLogout').button;
        assert(logout.reactive && logout.can_focus, 'Logout should be available in the test session');
        lockdown.set_boolean('disable-log-out', true);
        await wait();
        assert(!logout.reactive && !logout.can_focus && logout.visible &&
            logout.opacity < 255, 'Power controls do not reflect lockdown changes');
        lockdown.set_boolean('disable-log-out', false);
        await wait();
        assert(logout.reactive && logout.can_focus, 'Logout availability was not restored');

        let selected = null;
        menu._runPowerAction = (_actions, capability, method) => {
            selected = {capability, method};
        };
        const [x, y] = logout.get_transformed_position();
        const [width, height] = logout.get_transformed_size();
        global.testPointer.notify_absolute_motion(0, x + width / 2, y + height / 2);
        global.testPointer.notify_button(0, 1, Clutter.ButtonState.PRESSED);
        global.testPointer.notify_button(0, 1, Clutter.ButtonState.RELEASED);
        await wait();
        assert(selected?.capability === 'canLogout' && selected?.method === 'activateLogout',
            'Direct power control did not receive the pointer click');
        menu._runPowerAction = runPowerAction;

        for (const mode of ['light', 'dark']) {
            settings.set_string('appearance-mode', mode);
            await wait();
            for (const {button} of menu._powerButtons) {
                const [bx, by] = button.get_transformed_position();
                const [bw, bh] = button.get_transformed_size();
                assert(button.mapped && bw > 0 && bh >= 54 &&
                    bx >= menu._actor.x && bx + bw <= menu._actor.x + menu._actor.width &&
                    by >= menu._actor.y && by + bh <= menu._actor.y + menu._actor.height,
                `Power controls overflow the smallest ${mode} menu`);
                const [iw, ih] = button.get_child().get_first_child().get_transformed_size();
                assert(iw > 0 && ih > 0, 'Power control icon has no allocation');
                const label = button.get_child().get_last_child();
                const [lx, ly] = label.get_transformed_position();
                const [lw, lh] = label.get_transformed_size();
                assert(label.get_preferred_width(-1)[1] <= label.width &&
                    lx >= bx && lx + lw <= bx + bw && ly >= by && ly + lh <= by + bh,
                `Translated power label does not fit its ${mode} button`);
            }
        }
        let dispatched = 0;
        const fakeActions = {canLogout: true, activateLogout: () => dispatched++};
        menu._runPowerAction(fakeActions, 'canLogout', 'activateLogout');
        menu.close();
        await wait();
        assert(dispatched === 0 && menu._powerActionId === 0,
            'A queued power action survived menu closure');
        menu.open();
        menu._runPowerAction(fakeActions, 'canLogout', 'activateLogout');
        await wait();
        assert(dispatched === 1 && !menu._isOpen,
            'Power action was not dispatched after closing the menu');
    } finally {
        menu._runPowerAction = runPowerAction;
        menu.close();
        settings.set_value('appearance-mode', appearance);
        settings.set_value('menu-width', menuWidth);
        settings.set_value('menu-height', menuHeight);
        lockdown.set_value('disable-log-out', logoutDisabled);
        global.settings.set_value('always-show-log-out', alwaysLogout);
    }
}
