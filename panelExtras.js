import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

export class ShowDesktopButton {
    constructor(parent, settings) {
        this._parent = parent;
        this._settings = settings;
        this._hidden = [];
        this._signalId = 0;
        this._button = new St.Button({
            style_class: 'zorin-show-desktop',
            can_focus: true,
            reactive: true,
            accessible_name: _('Show desktop'),
            y_expand: true,
            visible: settings.get_boolean('show-desktop-button'),
        });
        this._button.connect('clicked', () => this._toggle());
        parent.add_child(this._button);
        this._signalId = settings.connect('changed::show-desktop-button', () => {
            this._button.visible = settings.get_boolean('show-desktop-button');
        });
    }

    destroy() {
        if (this._signalId) {
            this._settings.disconnect(this._signalId);
            this._signalId = 0;
        }
        this._button?.destroy();
        this._button = null;
        this._hidden = [];
    }

    _toggle() {
        const restorable = this._hidden.filter(window => window.minimized);
        if (restorable.length > 0) {
            for (const window of restorable)
                window.unminimize();
            this._hidden = [];
            return;
        }

        const windows = global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => window.get_window_type() === Meta.WindowType.NORMAL &&
                !window.minimized && !window.is_skip_taskbar());
        this._hidden = windows;
        for (const window of windows)
            window.minimize();
    }
}

export class WorkspaceIndicator {
    constructor(parent, settings) {
        this._settings = settings;
        this._ids = [];
        this._label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._button = new St.Button({
            style_class: 'zorin-workspace-indicator',
            can_focus: true,
            reactive: true,
            accessible_name: _('Workspaces'),
            child: this._label,
            visible: settings.get_boolean('show-workspace-indicator'),
        });
        this._button.connect('clicked', () => Main.overview.toggle());
        this._button.connect('scroll-event', (_actor, event) => {
            const direction = event.get_scroll_direction();
            const manager = global.workspace_manager;
            const active = manager.get_active_workspace_index();
            let index = active;
            if (direction === Clutter.ScrollDirection.UP)
                index = Math.max(active - 1, 0);
            else if (direction === Clutter.ScrollDirection.DOWN)
                index = Math.min(active + 1, manager.n_workspaces - 1);
            else
                return Clutter.EVENT_PROPAGATE;
            manager.get_workspace_by_index(index)?.activate(global.get_current_time());
            return Clutter.EVENT_STOP;
        });
        parent.add_child(this._button);

        const manager = global.workspace_manager;
        for (const signal of ['active-workspace-changed', 'notify::n-workspaces']) {
            this._ids.push([manager, manager.connect(signal, () => this._update())]);
        }
        this._ids.push([settings, settings.connect(
            'changed::show-workspace-indicator', () => {
                this._button.visible =
                    settings.get_boolean('show-workspace-indicator');
            })]);
        this._update();
    }

    destroy() {
        for (const [object, id] of this._ids)
            object.disconnect(id);
        this._ids = [];
        this._button?.destroy();
        this._button = null;
    }

    _update() {
        const manager = global.workspace_manager;
        this._label.text =
            `${manager.get_active_workspace_index() + 1}/${manager.n_workspaces}`;
    }
}
