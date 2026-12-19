import Meta from 'gi://Meta';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Shell from 'gi://Shell';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {TaskbarManager} from '../taskbar.js';
import {WindowPreviewManager} from '../windowPreview.js';
import {applyStylePreset, STYLE_PRESETS} from '../stylePresets.js';
import {StatusAreaManager} from '../statusArea.js';
import {getBoxVertical} from '../compat.js';
import {getPalette} from '../appearance.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

export async function run(panel, featuresOnly = false) {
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
    const themeSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    const savedAppearance = settings.get_value('appearance-mode');
    const savedScheme = themeSettings.get_value('color-scheme');
    const savedGtkTheme = themeSettings.get_value('gtk-theme');
    try {
        settings.set_string('appearance-mode', 'system');
        themeSettings.set_string('color-scheme', 'prefer-dark');
        assert(getPalette(settings).dark, 'System dark preference was ignored');
        themeSettings.set_string('color-scheme', 'default');
        themeSettings.set_string('gtk-theme', 'Adwaita');
        assert(!getPalette(settings).dark, 'Light GTK theme was ignored');
        themeSettings.set_string('gtk-theme', 'Adwaita-dark');
        assert(getPalette(settings).dark, 'Dark GTK theme was ignored');
        settings.set_string('appearance-mode', 'light');
        assert(!getPalette(settings).dark, 'Manual light mode was ignored');
        settings.set_string('appearance-mode', 'dark');
        assert(getPalette(settings).dark, 'Manual dark mode was ignored');
    } finally {
        settings.set_value('appearance-mode', savedAppearance);
        themeSettings.set_value('color-scheme', savedScheme);
        themeSettings.set_value('gtk-theme', savedGtkTheme);
    }

    const floatingKeys = ['panel-floating', 'panel-margin', 'panel-position',
        'show-secondary-monitors', 'show-workspace-indicator'];
    const savedFloating = floatingKeys.map(key => settings.get_value(key));
    const getPanelWindows = panel._getPanelWindows;
    try {
        settings.set_string('panel-position', 'bottom');
        settings.set_int('panel-margin', 12);
        settings.set_boolean('panel-floating', true);
        settings.set_boolean('show-secondary-monitors', true);
        settings.set_boolean('show-workspace-indicator', true);
        panel._getPanelWindows = () => [];
        panel._checkWindows();
        await wait();
        const primary = Main.layoutManager.primaryMonitor;
        const secondary = panel._secondaryPanels[0];
        assert(panel._workspaceIndicator._button.get_parent() === panel._statusContainer,
            'Workspace indicator is not grouped with the right-hand controls');
        const [workspaceX] = panel._workspaceIndicator._button.get_transformed_position();
        const [viewportX] = panel._taskViewport.get_transformed_position();
        assert(workspaceX >= viewportX + panel._taskViewport.width,
            'Workspace indicator is not to the right of the taskbar');
        assert(panel._panel.y + panel._panel.height < primary.y + primary.height,
            'Primary panel did not float');
        if (secondary) {
            assert(secondary.launcher.mapped, 'Secondary launcher is not visible');
            const task = secondary.taskbar._container.get_first_child();
            if (task) {
                const taskIcon = task.get_child().get_first_child()
                    .get_first_child().get_first_child();
                const [, launcherY] = secondary.launcher._zorinIcon.get_transformed_position();
                const [, taskY] = taskIcon.get_transformed_position();
                const difference = launcherY + secondary.launcher._zorinIcon.height / 2 -
                    taskY - taskIcon.height / 2;
                assert(Math.abs(difference) <=
                    2 * St.ThemeContext.get_for_stage(global.stage).scale_factor,
                'Secondary launcher and task icons are not vertically aligned');
            }
            secondary.launcher.emit('clicked', 1);
            assert(panel._applicationsMenu._isOpen &&
                panel._applicationsMenu._actor.x >= secondary.monitor.x &&
                panel._applicationsMenu._actor.x < secondary.monitor.x + secondary.monitor.width,
            'Secondary launcher did not open the menu on its monitor');
            panel._applicationsMenu.close();
            panel._applicationsMenu._panel = panel._panel;
        }
        const maximized = monitor => ({
            get_monitor: () => monitor.index,
            get_maximized: () => Meta.MaximizeFlags.BOTH,
            is_fullscreen: () => false,
        });
        if (secondary) {
            panel._getPanelWindows = () => [maximized(secondary.monitor)];
            panel._checkWindows();
            assert(secondary.panel.y + secondary.panel.height ===
                secondary.monitor.y + secondary.monitor.height,
            'Maximized secondary window did not dock its panel');
            assert(panel._panel.y + panel._panel.height < primary.y + primary.height,
                'Secondary window docked the primary panel');
        }
        panel._getPanelWindows = () => [maximized(primary)];
        panel._checkWindows();
        assert(panel._panel.y + panel._panel.height === primary.y + primary.height,
            'Maximized primary window did not dock its panel');
        if (secondary)
            assert(secondary.panel.y + secondary.panel.height <
                secondary.monitor.y + secondary.monitor.height,
            'Primary window docked the secondary panel');
        panel._getPanelWindows = () => [];
        panel._checkWindows();
        assert(panel._panel.y + panel._panel.height < primary.y + primary.height,
            'Restoring the window did not make the panel float again');
    } finally {
        panel._getPanelWindows = getPanelWindows;
        floatingKeys.forEach((key, i) => settings.set_value(key, savedFloating[i]));
        panel._checkWindows();
    }
    await wait();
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
            const launcherIcon = panel._launcher._zorinIcon;
            const taskIcon = buttons[0].get_child().get_first_child()
                .get_first_child().get_first_child();
            const [, launcherY] = launcherIcon.get_transformed_position();
            const [, taskY] = taskIcon.get_transformed_position();
            assert(Math.abs(launcherY + launcherIcon.height / 2 -
                taskY - taskIcon.height / 2) <= 2 * St.ThemeContext.get_for_stage(global.stage).scale_factor,
            'Menu launcher and task icons are not vertically aligned');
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

    if (featuresOnly)
        return;
    const appearance = settings.get_value('appearance-mode');
    const menuWidth = settings.get_value('menu-width');
    const menuHeight = settings.get_value('menu-height');
    const lockdown = new Gio.Settings({schema_id: 'org.gnome.desktop.lockdown'});
    const logoutDisabled = lockdown.get_value('disable-log-out');
    const alwaysLogout = global.settings.get_value('always-show-log-out');
    const runPowerAction = menu._runPowerAction;
    const toggleFavorite = menu._toggleFavorite;
    const systemAccent = settings.get_value('use-system-accent');
    const customAccent = settings.get_value('panel-accent-color');
    const hasSystemAccent = themeSettings.settings_schema.has_key('accent-color');
    const desktopAccent = hasSystemAccent ? themeSettings.get_value('accent-color') : null;
    const savedFavorites = global.settings.get_strv('favorite-apps');
    const openPreferences = panel._openPreferences;
    const english = ['Suspend', 'Restart…', 'Power Off…', 'Log Out…'];
    const spanish = ['Suspender', 'Reiniciar…', 'Apagar…', 'Cerrar sesión…'];
    const labels = GLib.getenv('TEST_LANGUAGE') === 'es' ? spanish : english;
    try {
        let edits = 0;
        panel._openPreferences = () => edits++;
        const [launcherX, launcherY] = panel._launcher.get_transformed_position();
        const [launcherWidth, launcherHeight] = panel._launcher.get_transformed_size();
        global.testPointer.notify_absolute_motion(0,
            launcherX + launcherWidth / 2, launcherY + launcherHeight / 2);
        global.testPointer.notify_button(0, 3, Clutter.ButtonState.PRESSED);
        global.testPointer.notify_button(0, 3, Clutter.ButtonState.RELEASED);
        await wait();
        assert(panel._panelMenu?.menu.isOpen, 'Launcher right-click did not open panel controls');
        const panelItems = panel._panelMenu.menu._getMenuItems();
        assert(panelItems[0].label.text === (GLib.getenv('TEST_LANGUAGE') === 'es'
            ? 'Editar panel…' : 'Edit panel…'), 'Panel context menu is not localized');
        panelItems[0].activate(null);
        assert(edits === 1, 'Edit panel did not open preferences');
        await wait();
        panel._openPanelMenu(panel._launcher, panel._panel);
        panel._panelMenu.menu._getMenuItems()[1].activate(null);
        assert(menu._isOpen && menu._selectedCategory[1] === null,
            'Add icons did not show all applications');
        await wait();
        menu.close();
        const realFavorite = savedFavorites.find(id => Shell.AppSystem.get_default().lookup_app(id));
        if (realFavorite) {
            panel._openPanelMenu(panel._launcher, panel._panel);
            const removeMenu = panel._panelMenu.menu._getMenuItems()[2].menu;
            removeMenu._getMenuItems()[savedFavorites.indexOf(realFavorite)].activate(null);
            assert(!global.settings.get_strv('favorite-apps').includes(realFavorite),
                'Remove pinned icon did not change favorites');
            global.settings.set_strv('favorite-apps', savedFavorites);
            await wait();
        }
        panel._destroyPanelMenu();
        settings.set_int('menu-width', 560);
        settings.set_int('menu-height', 360);
        global.settings.set_boolean('always-show-log-out', true);
        lockdown.set_boolean('disable-log-out', false);
        menu.open();
        await wait();
        for (const column of [menu._sidebarScroll, menu._categoryScroll, menu._appColumn]) {
            const [cx, cy] = column.get_transformed_position();
            const [cw, ch] = column.get_transformed_size();
            assert(cx >= menu._actor.x && cy >= menu._actor.y &&
                cx + cw <= menu._actor.x + menu._actor.width &&
                cy + ch <= menu._actor.y + menu._actor.height,
            'Menu columns overflow the compact layout');
        }
        assert(menu._categoryButtons[0].height <= 38 *
            St.ThemeContext.get_for_stage(global.stage).scale_factor,
        'Category rows did not become compact');
        settings.set_boolean('use-system-accent', false);
        settings.set_string('panel-accent-color', '#b43a52');
        let selectedCategory = menu._categoryButtons.find(button =>
            button._category === menu._selectedCategory[1]);
        assert(selectedCategory.style.includes('#b43a52') &&
            menu._searchBox.style.includes('#b43a52'),
        'Custom accent did not reach the menu');
        if (hasSystemAccent) {
            settings.set_boolean('use-system-accent', true);
            themeSettings.set_string('accent-color', 'green');
            await wait();
            selectedCategory = menu._categoryButtons.find(button =>
                button._category === menu._selectedCategory[1]);
            assert(selectedCategory.style.includes('#3a944a') &&
                menu._searchBox.style.includes('#3a944a') &&
                menu._search.style.includes('58, 148, 74'),
            'System accent change did not update the open menu');
        }

        let launches = 0;
        let favorites = 0;
        const appInfo = {
            get_id: () => 'panel-test-not-installed.desktop',
            get_name: () => 'Panel test application',
            get_description: () => '',
            get_icon: () => Gio.ThemedIcon.new('utilities-terminal-symbolic'),
            launch: () => launches++,
        };
        menu._toggleFavorite = () => favorites++;
        const appButton = menu._createAppItem(appInfo);
        menu._appList.insert_child_at_index(appButton, 0);
        await wait();
        const [appX, appY] = appButton.get_transformed_position();
        const [appWidth, appHeight] = appButton.get_transformed_size();
        global.testPointer.notify_absolute_motion(0, appX + appWidth / 2, appY + appHeight / 2);
        global.testPointer.notify_button(0, 3, Clutter.ButtonState.PRESSED);
        global.testPointer.notify_button(0, 3, Clutter.ButtonState.RELEASED);
        await wait();
        assert(menu._appContextMenu?.menu.isOpen && favorites === 0,
            'Application right-click did not show its pin action');
        menu._appContextMenu.menu._getMenuItems()[0].activate(null);
        await wait();
        assert(favorites === 1 && launches === 0 && menu._isOpen,
            'Application context action did not toggle the favorite');
        menu._destroyAppContextMenu();
        global.testPointer.notify_absolute_motion(0, appX + appWidth / 2, appY + appHeight / 2);
        global.testPointer.notify_button(0, 1, Clutter.ButtonState.PRESSED);
        global.testPointer.notify_button(0, 1, Clutter.ButtonState.RELEASED);
        await wait();
        assert(launches === 1 && !menu._isOpen,
            'Application did not launch and close the menu on click');
        appButton.destroy();
        menu._toggleFavorite = toggleFavorite;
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
            const hoverButton = menu._appList.get_first_child();
            if (hoverButton instanceof St.Button) {
                const [hx, hy] = hoverButton.get_transformed_position();
                const [hw, hh] = hoverButton.get_transformed_size();
                global.testPointer.notify_absolute_motion(0, hx + hw / 2, hy + hh / 2);
                await wait();
                assert(hoverButton.hover && hoverButton.style.includes('background-color: rgba(') &&
                    hoverButton.style.includes('box-shadow: inset 3px'),
                `Application hover highlight is missing in ${mode} mode`);
                global.testPointer.notify_absolute_motion(0, 0, 0);
                await wait();
                assert(!hoverButton.style.includes('box-shadow: inset 3px'),
                    'Application highlight remained after leaving the row');
            }
            for (const {button} of menu._powerButtons) {
                const [bx, by] = button.get_transformed_position();
                const [bw, bh] = button.get_transformed_size();
                const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
                assert(button.mapped && bw > 0 && bh >= 32 * scale && bh <= 48 * scale &&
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
        panel._openPreferences = openPreferences;
        panel._destroyPanelMenu();
        global.settings.set_strv('favorite-apps', savedFavorites);
        menu._runPowerAction = runPowerAction;
        menu._toggleFavorite = toggleFavorite;
        menu.close();
        settings.set_value('use-system-accent', systemAccent);
        settings.set_value('panel-accent-color', customAccent);
        if (desktopAccent)
            themeSettings.set_value('accent-color', desktopAccent);
        settings.set_value('appearance-mode', appearance);
        settings.set_value('menu-width', menuWidth);
        settings.set_value('menu-height', menuHeight);
        lockdown.set_value('disable-log-out', logoutDisabled);
        global.settings.set_value('always-show-log-out', alwaysLogout);
    }
}
