import Meta from 'gi://Meta';
import St from 'gi://St';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {TaskbarManager} from '../taskbar.js';
import {WindowPreviewManager} from '../windowPreview.js';

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

export async function run(panel) {
    const settings = panel._settings;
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
}
