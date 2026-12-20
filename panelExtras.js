import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import {boxLayoutProps} from './compat.js';

export class ShowDesktopButton {
    constructor(parent, settings, controller = null) {
        this._settings = settings;
        this._controller = controller;
        this._hidden = new WeakMap();
        this._windowSignals = new Map();
        this._signalId = 0;
        this._button = new St.Button({
            style_class: 'zorin-show-desktop',
            can_focus: true,
            reactive: true,
            accessible_name: _('Show desktop'),
            x_expand: false,
            y_expand: false,
            child: new St.Icon({
                icon_name: 'user-desktop-symbolic',
                icon_size: 14,
            }),
            visible: settings.get_boolean('show-desktop-button'),
        });
        this._button.connect('clicked', () => (this._controller ?? this)._toggle());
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
        for (const window of this._windowSignals.keys())
            this._forgetWindow(window);
        this._hidden = new WeakMap();
    }

    _toggle() {
        const workspace = global.workspace_manager.get_active_workspace();
        const windows = global.get_window_actors()
            .map(actor => actor.meta_window)
            .filter(window => window?.located_on_workspace(workspace));
        this._toggleWorkspace(workspace, windows);
    }

    _toggleWorkspace(workspace, windows) {
        const hidden = this._hidden.get(workspace);
        const restorable = windows.filter(window => hidden?.has(window) && window.minimized);
        for (const window of hidden ?? [])
            this._forgetWindow(window);
        this._hidden.delete(workspace);
        if (restorable.length > 0) {
            for (const window of restorable)
                window.unminimize();
            return;
        }

        const toMinimize = windows.filter(window =>
            window.get_window_type() === Meta.WindowType.NORMAL &&
            !window.minimized && !window.is_skip_taskbar() && window.can_minimize());
        const minimizedHere = new Set();
        this._hidden.set(workspace, minimizedHere);
        for (const window of toMinimize) {
            this._forgetWindow(window);
            window.minimize();
            if (!window.minimized)
                continue;
            minimizedHere.add(window);
            this._windowSignals.set(window, {
                windows: minimizedHere,
                ids: [
                    window.connect('notify::minimized', () => {
                        if (!window.minimized)
                            this._forgetWindow(window);
                    }),
                    window.connect('unmanaged', () => this._forgetWindow(window)),
                ],
            });
        }
    }

    _forgetWindow(window) {
        const state = this._windowSignals.get(window);
        if (!state)
            return;
        this._windowSignals.delete(window);
        state.windows.delete(window);
        for (const id of state.ids)
            window.disconnect(id);
    }
}

export class WorkspaceIndicator {
    constructor(parent, settings, onActivate) {
        this._ids = [];
        const content = new St.BoxLayout({
            ...boxLayoutProps(true),
            style_class: 'zorin-tray-tile-content',
        });
        content.add_child(new St.Icon({
            icon_name: 'focus-windows-symbolic',
            icon_size: 20,
        }));
        this._label = new St.Label({x_align: Clutter.ActorAlign.CENTER});
        content.add_child(this._label);
        this._button = new St.Button({
            style_class: 'zorin-tray-tile zorin-workspace-indicator',
            can_focus: true,
            reactive: true,
            accessible_name: _('Workspaces'),
            child: content,
            visible: settings.get_boolean('show-workspace-indicator'),
        });
        this._button.connect('clicked', onActivate);
        this._button.connect('scroll-event', (_actor, event) => {
            const direction = event.get_scroll_direction();
            if (direction === Clutter.ScrollDirection.UP)
                this._switchWorkspace(-1);
            else if (direction === Clutter.ScrollDirection.DOWN)
                this._switchWorkspace(1);
            else
                return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        });
        this._button.connect('key-press-event', (_actor, event) => {
            switch (event.get_key_symbol()) {
            case Clutter.KEY_Page_Up:
                this._switchWorkspace(-1);
                break;
            case Clutter.KEY_Page_Down:
                this._switchWorkspace(1);
                break;
            default:
                return Clutter.EVENT_PROPAGATE;
            }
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
        this._button.accessible_name = `${_('Workspaces')}: ${this._label.text}`;
    }

    _switchWorkspace(step) {
        const manager = global.workspace_manager;
        const active = manager.get_active_workspace_index();
        const target = Math.min(Math.max(active + step, 0), manager.n_workspaces - 1);
        if (target !== active)
            manager.get_workspace_by_index(target)?.activate(global.get_current_time());
    }
}
