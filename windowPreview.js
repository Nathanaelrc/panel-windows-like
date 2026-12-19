import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {boxLayoutProps, getTaskWindows, snap} from './compat.js';

const SHOW_DELAY = 180;
const HIDE_DELAY = 160;
const MAX_PREVIEWS = 4;
const PREVIEW_WIDTH = 224;
const PREVIEW_HEIGHT = 156;

export class WindowPreviewManager {
    constructor(panel, settings, monitorIndex = null) {
        this._panel = panel;
        this._settings = settings;
        this._monitorIndex = monitorIndex;
        this._showId = 0;
        this._hideId = 0;
        this._actor = null;
    }

    scheduleShow(app, sourceActor) {
        this.cancelHide();
        this.cancelShow();

        if (!this._settings.get_boolean('show-window-previews'))
            return;

        this._showId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SHOW_DELAY, () => {
            this._showId = 0;
            this.show(app, sourceActor);
            return GLib.SOURCE_REMOVE;
        });
    }

    show(app, sourceActor) {
        this.cancelShow();
        this.cancelHide();
        const windows = this._getWindows(app).slice(0, MAX_PREVIEWS);
        if (windows.length === 0)
            return this.close();

        this.close();
        const previews = new St.BoxLayout({
            name: 'zorin-window-preview-list',
            style_class: 'zorin-window-preview-list',
            reactive: true,
            track_hover: true,
        });

        for (const window of windows)
            previews.add_child(this._createCard(window));

        previews.connect('notify::hover', () => {
            if (previews.hover)
                this.cancelHide();
            else
                this.scheduleClose();
        });

        this._actor = previews;
        Main.layoutManager.uiGroup.add_child(previews);
        this._position(sourceActor);
    }

    scheduleClose() {
        this.cancelShow();
        if (this._hideId)
            return;

        this._hideId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HIDE_DELAY, () => {
            this._hideId = 0;
            this.close();
            return GLib.SOURCE_REMOVE;
        });
    }

    cancelHide() {
        if (!this._hideId)
            return;
        GLib.source_remove(this._hideId);
        this._hideId = 0;
    }

    cancelShow() {
        if (!this._showId)
            return;
        GLib.source_remove(this._showId);
        this._showId = 0;
    }

    close() {
        this.cancelHide();
        this.cancelShow();
        this._actor?.destroy();
        this._actor = null;
    }

    destroy() {
        this.close();
    }

    _getWindows(app) {
        return getTaskWindows(app, this._settings, this._monitorIndex).filter(window => {
            const actor = window.get_compositor_private();
            return actor && !window.is_override_redirect();
        });
    }

    _createCard(window) {
        const card = new St.Button({
            style_class: 'zorin-window-preview-card',
            can_focus: true,
            reactive: true,
        });
        const content = new St.BoxLayout({
            ...boxLayoutProps(true),
            x_expand: true,
            y_expand: true,
        });
        const viewport = new St.Widget({
            style_class: 'zorin-window-preview-viewport',
            width: PREVIEW_WIDTH,
            height: PREVIEW_HEIGHT,
            clip_to_allocation: true,
        });
        const source = window.get_compositor_private();
        const frame = source?.get_allocation_box() ?? window.get_frame_rect();
        const sourceWidth = Math.max(frame.x2 - frame.x1 || frame.width || 1, 1);
        const sourceHeight = Math.max(frame.y2 - frame.y1 || frame.height || 1, 1);
        const scale = Math.min(
            PREVIEW_WIDTH / sourceWidth,
            PREVIEW_HEIGHT / sourceHeight,
            1);

        if (source) {
            const clone = new Clutter.Clone({
                source,
                scale_x: scale,
                scale_y: scale,
            });
            clone.set_position(
                snap((PREVIEW_WIDTH - sourceWidth * scale) / 2),
                snap((PREVIEW_HEIGHT - sourceHeight * scale) / 2));
            viewport.add_child(clone);
        }

        const title = new St.Label({
            text: window.get_title() || '',
            style_class: 'zorin-window-preview-title',
            x_expand: true,
        });
        title.clutter_text.set_line_wrap(false);
        title.clutter_text.ellipsize = 3;

        content.add_child(viewport);
        content.add_child(title);
        card.set_child(content);
        card.connect('clicked', () => {
            this.close();
            Main.activateWindow(window);
        });
        return card;
    }

    _position(sourceActor) {
        if (!sourceActor)
            return;
        const [sourceX, sourceY] = sourceActor.get_transformed_position();
        const monitor = Main.layoutManager.monitors.find(monitor =>
            sourceX >= monitor.x && sourceX < monitor.x + monitor.width &&
            sourceY >= monitor.y && sourceY < monitor.y + monitor.height) ??
            Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;

        const [, width] = this._actor.get_preferred_width(-1);
        const [, height] = this._actor.get_preferred_height(width);
        const [sourceWidth, sourceHeight] = sourceActor.get_transformed_size();
        const position = this._settings.get_string('panel-position');
        let x = snap(sourceX + sourceWidth / 2 - width / 2);
        let y = snap(this._panel.y - height - 8);
        if (position === 'top')
            y = this._panel.y + this._panel.height + 8;
        else if (position === 'left' || position === 'right') {
            x = position === 'left'
                ? this._panel.x + this._panel.width + 8
                : this._panel.x - width - 8;
            y = snap(sourceY + sourceHeight / 2 - height / 2);
        }
        x = Math.max(monitor.x + 8,
            Math.min(x, monitor.x + monitor.width - width - 8));
        y = Math.max(monitor.y + 8,
            Math.min(y, monitor.y + monitor.height - height - 8));
        this._actor.set_position(x, y);
    }
}
