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
import {ShowDesktopButton} from '../panelExtras.js';
import {getBoxVertical} from '../compat.js';
import {getPalette} from '../appearance.js';
import {getLauncherIcon} from '../launcherIcons.js';
import {scanFiles} from '../fileSearch.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

function wait() {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

export async function run(panel, featuresOnly = false) {
    const settings = panel._settings;
    try {
        const rectBefore = panel._panel.get_transformed_size();
        panel._recoverAfterResume();
        await wait();
        assert(panel._panel.visible && panel._panel.reactive &&
            panel._panel.opacity === 255 &&
            panel._panel.get_parent() === Main.layoutManager.uiGroup &&
            panel._strut.get_parent() === Main.layoutManager.uiGroup &&
            panel._panel.get_transformed_size().every(Number.isFinite),
        'The panel was not visibly recovered after suspend/resume');
        assert(rectBefore.every(Number.isFinite),
        'The panel geometry was invalid before resume recovery');
    } finally {
        for (const id of panel._resumeTimeouts)
            GLib.source_remove(id);
        panel._resumeTimeouts.clear();
    }
    assert(panel._isDockExtension('ding@rastersoft.com') &&
        panel._isDockExtension('dash-to-dock@example.com') &&
        panel._isDockExtension('ubuntu-dock@ubuntu.com') &&
        !panel._isDockExtension('dash-to-panel@example.com') &&
        !panel._isDockExtension('test-extension@local'),
    'GNOME Dock and Desktop Icons detection included the wrong extensions');
    const overviewDash = Main.overview.dash;
    assert(!overviewDash.visible && overviewDash.height === 0,
        'Activities dash should be hidden while the panel is enabled');
    panel._settings.set_boolean('hide-overview-dash', false);
    assert(overviewDash.visible && !overviewDash.height_set,
        'Activities dash was not restored when the option was disabled');
    panel._settings.set_boolean('hide-overview-dash', true);
    assert(!overviewDash.visible && overviewDash.height === 0,
        'Activities dash was not hidden again');
    const scanRoot = GLib.dir_make_tmp('zorin-file-search-XXXXXX');
    try {
        for (const path of ['Docs/Informe Café.txt', '.private/informe cafe.txt', 'other.txt']) {
            GLib.mkdir_with_parents(GLib.path_get_dirname(`${scanRoot}/${path}`), 0o700);
            const file = Gio.File.new_for_path(`${scanRoot}/${path}`);
            file.replace_contents('x', null, false, Gio.FileCreateFlags.NONE, null);
        }
        const found = await scanFiles('informe cafe', null,
            {root: Gio.File.new_for_path(scanRoot)});
        assert(found.length === 1 && found[0].file.get_basename() === 'Informe Café.txt',
            'Unindexed file search did not find nested files or skip hidden folders');
    } finally {
        GLib.spawn_command_line_sync(`rm -rf ${GLib.shell_quote(scanRoot)}`);
    }
    const missing = getLauncherIcon('missing-distribution-icon', true);
    assert(missing.get_names().includes('view-app-grid-symbolic'),
        'A missing launcher icon does not include a drawable fallback');
    for (const [name, file] of [
        ['ubuntu', 'ubuntu-logo.svg'], ['debian', 'debian-logo.png'],
    ]) {
        if (GLib.get_system_data_dirs().some(dir =>
            Gio.File.new_for_path(`${dir}/pixmaps/${file}`).query_exists(null))) {
            assert(getLauncherIcon(`distributor-logo-${name}`) instanceof Gio.FileIcon,
                `The ${name} logo on disk was ignored`);
        }
    }
    const originalOrientation = getBoxVertical(Main.panel._rightBox);
    new StatusAreaManager(panel._statusContainer, panel._panel, settings).disable();
    assert(getBoxVertical(Main.panel._rightBox) === originalOrientation,
        'Disabling a status area before enable changed the stock panel');
    const keys = ['group-windows', 'show-window-titles', 'current-monitor-only',
        'task-horizontal-padding', 'show-window-previews', 'show-badges'];
    const original = keys.map(key => settings.get_value(key));
    const container = new St.BoxLayout();
    Main.layoutManager.uiGroup.add_child(container);
    const tasks = new TaskbarManager(container, container, settings, 0);
    try {
        tasks._createOverflow();
        settings.set_boolean('group-windows', false);
        settings.set_boolean('show-window-titles', true);
        settings.set_boolean('current-monitor-only', true);
        settings.set_int('task-horizontal-padding', 16);
        settings.set_boolean('show-window-previews', false);
        settings.set_boolean('show-badges', true);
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
        const [, focusedWidth] = initial[0].get_preferred_width(-1);
        for (const hover of [true, false]) {
            initial[0].hover = hover;
            const [, width] = initial[0].get_preferred_width(-1);
            assert(width === focusedWidth, 'Hover changed the width of the focused favorite');
        }
        first.title = 'Renamed window';
        tasks._refresh();
        assert(container.get_children()[0] !== initial[0] &&
            container.get_children()[1] === initial[1],
        'A title change rebuilt unaffected tasks');
        const beforeBadge = container.get_children();
        tasks._launcherEntries.set(other.get_id(), {
        countVisible: true, count: 2, progressVisible: true, progress: 0.5,
        });
        tasks._refresh();
        assert(container.get_children()[0] === beforeBadge[0] &&
        container.get_children()[1] === beforeBadge[1],
        'Badge or progress rebuilt an existing task');
        const overlay = beforeBadge[1]._zorinBadge;
        assert(overlay.badge.visible && overlay.badge.text === '2' &&
        overlay.track.visible && overlay.fill.width === Math.round(overlay.iconSize / 2),
        'Badge or progress did not update in place');
        const currentPosition = settings.get_value('panel-position');
        settings.set_string('panel-position', 'bottom');
        tasks.setAvailableSize(1);
        tasks._syncOverflow();
        assert(tasks._overflowButton.visible &&
            container.get_children().filter(actor => actor !== tasks._overflowButton).length === 0 &&
            tasks._overflowRows.flatMap(row => row.get_children())
                .every((button, i) => button === beforeBadge[i]),
        'Overflow must move the existing tasks into the popup in order');
        tasks._overflowButton.emit('clicked', 1);
        assert(tasks._overflowMenu.isOpen && beforeBadge[1].mapped,
            'An overflow task was not visible after opening the popup');
        await wait();
        tasks.setAvailableSize(2048);
        tasks._syncOverflow();
        assert(!tasks._overflowButton.visible && !tasks._overflowMenu.isOpen &&
            beforeBadge.slice(0, 2).every(button => button.get_parent() === container),
        'Available space did not restore the existing overflow tasks');
        settings.set_value('panel-position', currentPosition);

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
    const quickAnswers = settings.get_value('menu-quick-answers');
    const launchUri = Gio.AppInfo.launch_default_for_uri;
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

        let launched = null;
        const searchApp = (name, description = '') => ({
            get_name: () => name,
            get_id: () => name,
            get_description: () => description,
            get_icon: () => Gio.ThemedIcon.new('utilities-terminal-symbolic'),
            launch: () => (launched = name),
        });
        menu.open();
        menu._installedApps = [
            searchApp('Editor', 'Resume documents'), searchApp('PDF Résumé'),
            searchApp('Résumé Writer'), searchApp('Résumé'), searchApp('Terminal'),
        ];
        menu._search.set_text('RESUME');
        const results = menu._searchAppList.get_children();
        assert(menu._searchAppColumn.mapped &&
            results.map(button => button.accessible_name).join('|') ===
            'Résumé|Résumé Writer|PDF Résumé|Editor',
        'Search did not display ranked application results');
        assert(!menu._actor.get_children().some(actor =>
            actor.has_style_class_name('zorin-system-search')),
        'The menu still creates the unused Shell search view');
        results[0].emit('clicked', 1);
        assert(launched === 'Résumé' && !menu._isOpen && menu._search.get_text() === '',
            'Activating a search result did not close and clear the menu');
        menu.open();
        menu._search.set_text('test report');
        menu._showFileResults(['trash:///', 'file:///tmp/test%20report.pdf']);
        assert(menu._firstSearchResult()?.accessible_name === 'test report.pdf' &&
            menu._searchFileList.get_children().filter(child => child instanceof St.Button).length === 1,
        'A local file must be a selectable result when no app matches');
        const openedUris = [];
        Gio.AppInfo.launch_default_for_uri = uri => openedUris.push(uri);
        menu._firstSearchResult().emit('clicked', 1);
        assert(menu._searchFileList.get_n_children() === 0 && menu._fileSearchId === 0,
            'Closing the menu did not clear file results and cancel the pending search');
        assert(!menu._isOpen && openedUris[0] === 'file:///tmp/test%20report.pdf',
            'Clicking a file did not pass its URI to the default app');

        settings.set_boolean('menu-quick-answers', false);
        menu.open();
        menu._search.set_text('www: café & té');
        assert(menu._quickRow.mapped && !menu._searchAppColumn.visible && menu._fileSearchId === 0,
            'A Google query did not show the web action instead of local results');
        menu._quickRow.emit('clicked', 1);
        await wait();
        assert(!menu._isOpen && openedUris.length === 2 &&
            openedUris[1] === 'https://www.google.com/search?q=caf%C3%A9%20%26%20t%C3%A9',
        'Clicking the Google action did not open the encoded search in the default browser');
    } finally {
        if (menu._isOpen)
            menu.close();
        Gio.AppInfo.launch_default_for_uri = launchUri;
        settings.set_value('menu-quick-answers', quickAnswers);
        menu._appSystem = appSystem;
        menu._installedApps = null;
        menu._categoryCache.clear();
        menu._selectedCategory = category;
        menu._renderedApps = null;
        menu._refreshApplications();
    }

    const desktop = new ShowDesktopButton(new St.BoxLayout(), settings);
    const makeDesktopWindow = (initiallyMinimized = false) => {
        const signals = new Map();
        let id = 0;
        const emit = name => {
            for (const [signal, callback] of signals.values()) {
                if (signal === name)
                    callback();
            }
        };
        return {
            minimized: initiallyMinimized,
            can_minimize: () => true,
            get_window_type: () => Meta.WindowType.NORMAL,
            is_skip_taskbar: () => false,
            connect(name, callback) {
                signals.set(++id, [name, callback]);
                return id;
            },
            disconnect: signalId => signals.delete(signalId),
            minimize() { this.minimized = true; emit('notify::minimized'); },
            unminimize() { this.minimized = false; emit('notify::minimized'); },
            close: () => emit('unmanaged'),
        };
    };
    try {
        const workspace = {};
        const otherWorkspace = {};
        const owned = makeDesktopWindow();
        const manuallyMinimized = makeDesktopWindow(true);
        const reopened = makeDesktopWindow();
        const closed = makeDesktopWindow();
        const other = makeDesktopWindow();
        desktop._toggleWorkspace(workspace, [owned, manuallyMinimized, reopened, closed]);
        assert(owned.minimized && reopened.minimized && closed.minimized, 'Desktop did not hide open windows');
        reopened.unminimize();
        reopened.minimize();
        closed.close();
        desktop._toggleWorkspace(otherWorkspace, [other]);
        desktop._toggleWorkspace(workspace, [owned, manuallyMinimized, reopened]);
        assert(!owned.minimized && manuallyMinimized.minimized && reopened.minimized && other.minimized,
            'Desktop restored windows it did not own or from another workspace');
    } finally {
        const parent = desktop._button.get_parent();
        desktop.destroy();
        parent.destroy();
    }

    const position = settings.get_string('panel-position');
    const indicator = new PanelMenu.Button(0, 'Panel test indicator');
    indicator.add_child(new St.Icon({icon_name: 'utilities-terminal-symbolic'}));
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
        'show-secondary-monitors', 'show-workspace-indicator', 'show-desktop-button',
        'status-spacing'];
    const savedFloating = floatingKeys.map(key => settings.get_value(key));
    const getPanelWindows = panel._getPanelWindows;
    try {
        settings.set_string('panel-position', 'bottom');
        settings.set_int('panel-margin', 12);
        settings.set_boolean('panel-floating', true);
        settings.set_boolean('show-secondary-monitors', true);
        settings.set_boolean('show-workspace-indicator', true);
        settings.set_boolean('show-desktop-button', true);
        settings.set_int('status-spacing', 10);
        panel._getPanelWindows = () => [];
        panel._checkWindows();
        await wait();
        const primary = Main.layoutManager.primaryMonitor;
        const secondary = panel._secondaryPanels[0];
        const statusGroup = panel._statusArea._statusGroup;
        const compactClock = panel._statusArea._clockContainer;
        assert(statusGroup.contains(Main.panel._rightBox) && statusGroup.contains(compactClock) &&
            statusGroup.get_theme_node().get_background_color().alpha > 0,
        'Clock and system icons do not share a tinted background');
        const horizontalBluetooth = panel._statusArea._horizontalBluetooth;
        assert(horizontalBluetooth?.visible &&
            horizontalBluetooth.icon_size === 16 &&
            /bluetooth/.test(horizontalBluetooth.icon_name ?? ''),
        'Horizontal Bluetooth icon is missing or not consistent with vertical status icons');
        const idleTint = statusGroup.get_theme_node().get_background_color().alpha;
        const previousFocus = global.stage.get_key_focus();
        try {
            Main.panel.statusArea.dateMenu.grab_key_focus();
            await wait();
            assert(statusGroup.get_theme_node().get_background_color().alpha > idleTint,
                'Focusing the clock did not highlight the entire status group');
        } finally {
            global.stage.set_key_focus(previousFocus);
        }
        const tray = panel._statusArea._trayButton;
        const trayIcon = tray.get_child();
        const quickSettings = Main.panel.statusArea.quickSettings;
        const firstVisibleIcon = actor => {
            if (!actor.mapped)
                return null;
            if (actor instanceof St.Icon)
                return actor;
            for (const child of actor.get_children()) {
                const icon = firstVisibleIcon(child);
                if (icon)
                    return icon;
            }
            return null;
        };
        const firstIcon = firstVisibleIcon(quickSettings);
        assert(firstIcon, 'Quick Settings has no visible status icon');
        const [firstIconX] = firstIcon.get_transformed_position();
        const [trayIconX] = trayIcon.get_transformed_position();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const iconGap = (firstIconX - trayIconX - trayIcon.get_transformed_size()[0]) / scale;
        assert(iconGap >= 0 && iconGap <= 64,
            `Spacing between the tray arrow and first system icon: ${iconGap}px (expected 0–64px)`);
        const trayMenu = panel._statusArea._trayMenu;
        const workspace = panel._statusArea._workspaceIndicator._button;
        assert(statusGroup.contains(tray) && !workspace.mapped,
            'Workspace indicator is not hidden in the system tray');
        tray.emit('clicked', 1);
        assert(trayMenu.isOpen && workspace.mapped && panel._statusArea.hasOpenMenu(),
            'Opening the system tray did not reveal the workspace tile');
        tray.emit('clicked', 1);
        assert(!trayMenu.isOpen && !workspace.mapped, 'The system tray did not close');
        const [trayX] = tray.get_transformed_position();
        const [viewportX] = panel._taskViewport.get_transformed_position();
        assert(trayX >= viewportX + panel._taskViewport.width,
            'System tray is not to the right of the taskbar');
        settings.set_string('app-menu-icon', 'hadassaos-logo');
        panel._updateLauncherIcon();
        await wait();
        assert(panel._launcher._zorinIcon.icon_size >=
            1 &&
            panel._launcher._zorinIcon.icon_size <=
            settings.get_int('panel-height') - 12 &&
            panel._launcher._zorinIcon.y_align === Clutter.ActorAlign.CENTER &&
            panel._launcher._zorinIcon.x_align === Clutter.ActorAlign.CENTER,
        'HadassaOS logo was not centered or kept inside the panel');
        const [statusX] = statusGroup.get_transformed_position();
        const desktop = panel._showDesktop._button;
        const [desktopX] = desktop.get_transformed_position();
        const [panelX] = panel._panel.get_transformed_position();
        assert(desktopX >= statusX + statusGroup.width - 1 &&
            Math.abs(desktopX + desktop.width - (panelX + panel._panel.width)) <= 1,
        'Status and desktop controls are not in order at the panel edge');
        assert(panel._panel.y + panel._panel.height < primary.y + primary.height,
            'Primary panel did not float');
        if (secondary) {
            assert(secondary.launcher.mapped, 'Secondary launcher is not visible');
            const task = secondary.taskbar._container.get_first_child();
            if (task?._zorinApp) {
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

            const mirror = secondary.mirror;
            const mirrorClone = mirror.get_child();
            const secondaryDesktop = secondary.showDesktop._button;
            const [mirrorX, mirrorY] = mirrorClone.get_transformed_position();
            const [secondaryDesktopX] = secondaryDesktop.get_transformed_position();
            assert(mirror.mapped && mirrorClone.width === panel._statusContainer.width &&
                mirrorX >= secondary.monitor.x &&
                secondaryDesktopX >= mirrorX + mirrorClone.width - 1 &&
                Math.abs(secondaryDesktopX + secondaryDesktop.width -
                    (secondary.panel.x + secondary.panel.width)) <= 1,
            'Secondary panel does not show the status icons and desktop button at its edge');
            const [statusContainerX, statusContainerY] =
                panel._statusContainer.get_transformed_position();
            const dateMenu = Main.panel.statusArea.dateMenu;
            const [dateX, dateY] = dateMenu.container.get_transformed_position();
            const dateCenterX = mirrorX + dateX - statusContainerX + dateMenu.container.width / 2;
            assert(panel._statusArea.activateAt(mirrorClone, dateCenterX,
                mirrorY + dateY - statusContainerY + dateMenu.container.height / 2,
                secondary.panel) && dateMenu.menu.isOpen,
            'Clicking the mirrored clock did not open the calendar');
            await wait();
            const [calendarX] = dateMenu.menu.box.get_transformed_position();
            const calendarWidth = dateMenu.menu.box.get_transformed_size()[0];
            assert(calendarX >= secondary.monitor.x &&
                calendarX + calendarWidth <= secondary.monitor.x + secondary.monitor.width,
            'The mirrored calendar did not open on the secondary monitor');
            dateMenu.menu.close(0);
            await wait();
            dateMenu.menu.open(0);
            await wait();
            const [primaryCalendarX] = dateMenu.menu.box.get_transformed_position();
            assert(primaryCalendarX >= primary.x &&
                primaryCalendarX < primary.x + primary.width,
            'The calendar stayed on the secondary monitor after opening from the primary panel');
            dateMenu.menu.close(0);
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
        await wait();
        assert(!panel._statusArea._horizontalBluetooth.visible,
            'Horizontal Bluetooth duplicate remained visible in a vertical panel');
        const quickState = panel._statusArea._compact.get(
            Main.panel.statusArea.quickSettings);
        const quickGrid = quickState?.replacement?.has_style_class_name?.(
            'zorin-compact-status-column')
            ? quickState.replacement
            : quickState?.replacement;
        const quickRows = quickGrid instanceof St.BoxLayout
            ? quickGrid.get_children() : [];
        const quickActors = [];
        const collectQuickActors = actor => {
            quickActors.push(actor);
            actor.get_children().forEach(collectQuickActors);
        };
        quickRows.forEach(collectQuickActors);
        const quickIcons = quickActors.filter(actor => actor instanceof St.Icon);
        const battery = quickActors.find(actor =>
            actor instanceof St.BoxLayout &&
            actor.has_style_class_name('zorin-battery-indicator'));
        const network = quickIcons.find(icon =>
            /network|wireless|wired/.test(icon.icon_name ?? '') ||
            /Network/.test(icon.accessible_name ?? ''));
        const bluetooth = quickIcons.find(icon =>
            /bluetooth/.test(icon.icon_name ?? '') ||
            /Bluetooth/.test(icon.accessible_name ?? ''));
        const compactQuickHeight = quickGrid.get_transformed_size()[1] /
            St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const compactClock = panel._statusArea._clockContainer;
        const [, quickY] = quickGrid.get_transformed_position();
        const [, clockY] = compactClock.get_transformed_position();
        assert(compactQuickHeight >= 110 && compactQuickHeight <= 150 &&
            quickRows.length === 4 &&
            (!compactClock.mapped || quickY + compactQuickHeight <= clockY ||
                quickY >= clockY + compactClock.height),
        'Vertical Quick Settings need four separated live children');
        const visibleRows = quickRows.filter(row => row.visible);
        for (let i = 1; i < visibleRows.length; i++) {
            const [, prevY] = visibleRows[i - 1].get_transformed_position();
            const [, prevHeight] = visibleRows[i - 1].get_transformed_size();
            const [, rowY] = visibleRows[i].get_transformed_position();
            assert(prevY + prevHeight <= rowY + 0.5,
                'Vertical Quick Settings rows must not overlap');
        }
        panel._statusArea._trayButton.emit('clicked', 1);
        await wait();
        const trayMenu = panel._statusArea._trayMenu;
        const trayActor = trayMenu.box ?? trayMenu._boxPointer ?? trayMenu.actor;
        const [panelX] = panel._panel.get_transformed_position();
        const [trayX] = trayActor.get_transformed_position();
        const panelWidth = panel._panel.get_transformed_size()[0];
        const trayGap = (trayX - panelX - panelWidth) /
            St.ThemeContext.get_for_stage(global.stage).scale_factor;
        assert(trayMenu.isOpen && trayGap >= 10 &&
            trayGap <= 14,
        'Tray shortcuts did not keep the native-style separation from a vertical panel');
        trayMenu.close(0);
        await wait();
        const trayIcon = panel._statusArea._trayButton.get_child();
        const visibleIcons = [];
        const collect = actor => {
            if (!actor.mapped)
                return;
            if (actor instanceof St.Icon && actor !== trayIcon)
                visibleIcons.push(actor);
            actor.get_children().forEach(collect);
        };
        collect(Main.panel._rightBox);
        const [, trayY] = trayIcon.get_transformed_position();
        const trayBottom = trayY + trayIcon.get_transformed_size()[1];
        const firstY = Math.min(...visibleIcons.map(icon => icon.get_transformed_position()[1]));
        const verticalGap = (firstY - trayBottom) /
            St.ThemeContext.get_for_stage(global.stage).scale_factor;
        assert(visibleIcons.length > 0 && verticalGap >= 0 && verticalGap <= 22,
            `Side panel gap between the tray arrow and first system icon: ${verticalGap}px (expected 0–22px)`);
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
    const assertMenuCentered = preset => {
        const actor = menu._actor;
        const monitor = Main.layoutManager.primaryMonitor;
        assert(menu._isOpen && Math.abs(actor.x + actor.width / 2 -
            (monitor.x + monitor.width / 2)) <= 1,
        `${preset} did not center the open applications menu on its monitor`);
    };
    try {
        panel._taskbar._favorites = {getFavorites: () => [0, 1, 2].map(index => ({
            get_id: () => `panel-layout-${index}.desktop`,
            get_name: () => `Layout ${index}`,
            get_windows: () => [],
            create_icon_texture: size => new St.Icon({
                icon_name: 'utilities-terminal-symbolic', icon_size: size,
            }),
        }))};
        settings.set_string('panel-position', 'bottom');
        applyStylePreset(settings, STYLE_PRESETS.Zorin);
        panel._launcher.emit('clicked', 1);
        assert(menu._isOpen && menu._actor.x < Main.layoutManager.primaryMonitor.x +
            (Main.layoutManager.primaryMonitor.width - menu._actor.width) / 2,
        'The Zorin preset did not keep the applications menu at the left edge');
        applyStylePreset(settings, STYLE_PRESETS['Windows 11']);
        await wait();
        assertMenuCentered('Applying Windows 11');
        menu.close();
        panel._launcher.emit('clicked', 1);
        assertMenuCentered('Opening the Windows 11 menu');
        menu.close();

        applyStylePreset(settings, layout);
        for (const edge of ['bottom', 'left', 'top', 'right', 'bottom']) {
            settings.set_string('panel-position', edge);
            await wait();
            await wait();
            for (const actor of [panel._launcher,
                ...panel._taskContainer.get_children().filter(child => child.visible),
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
            const buttons = panel._taskContainer.get_children().filter(child => child._zorinApp);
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
            panel._launcher.emit('clicked', 1);
            assertMenuCentered('macOS');
            menu.close();
        }
        let activated = null;
        const crowded = Array.from({length: 80}, (_, index) => ({
            get_id: () => `panel-overflow-${index}.desktop`,
            get_name: () => `Overflow ${index}`,
            get_windows: () => [],
            activate: () => (activated = index),
            create_icon_texture: size => new St.Icon({
                icon_name: 'utilities-terminal-symbolic', icon_size: size,
            }),
        }));
        panel._taskbar._favorites = {getFavorites: () => crowded};
        panel._taskbar._refresh();
        await wait();
        const toggle = panel._taskbar._overflowButton;
        const hidden = panel._taskbar._overflowRows.flatMap(row => row.get_children());
        const inline = panel._taskContainer.get_children().filter(button => button._zorinApp);
        assert(toggle.mapped && inline.length > 0 && hidden.length > 0 &&
            [...inline, ...hidden].every((button, index) => button._zorinApp === crowded[index]) &&
            inline.length + hidden.length === crowded.length,
        'A full taskbar did not preserve the complete app order across the overflow boundary');
        const [toggleX] = toggle.get_transformed_position();
        const [statusX] = panel._statusContainer.get_transformed_position();
        assert(toggleX + toggle.width <= statusX + 1,
            'The overflow button overlaps the system controls');
        toggle.emit('clicked', 1);
        await wait();
        const [x, y] = hidden[0].get_transformed_position();
        const [width, height] = hidden[0].get_transformed_size();
        global.testPointer.notify_absolute_motion(0, x + width / 2, y + height / 2);
        global.testPointer.notify_button(0, 1, Clutter.ButtonState.PRESSED);
        global.testPointer.notify_button(0, 1, Clutter.ButtonState.RELEASED);
        await wait();
        assert(activated === inline.length && !panel._taskbar._overflowMenu.isOpen,
            'Clicking an overflow icon did not activate its app and close the popup');
    } finally {
        if (menu._isOpen)
            menu.close();
        panel._taskbar._favorites = favorites;
        panel._taskbar._refresh();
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
        const keyboard = (Clutter.get_default_backend?.() ??
            global.stage.get_context().get_backend()).get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        panel._launcher.grab_key_focus();
        keyboard.notify_keyval(0, Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(0, Clutter.KEY_F10, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(0, Clutter.KEY_F10, Clutter.KeyState.RELEASED);
        keyboard.notify_keyval(0, Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED);
        await wait();
        assert(panel._panelMenu?.menu.isOpen, 'Shift+F10 did not open the launcher context menu');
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
