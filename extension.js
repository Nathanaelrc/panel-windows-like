import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {PanelManager} from './panel.js';

export default class ZorinStylePanelExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._panelManager = new PanelManager(this._settings, () => this.openPreferences());
        try {
            this._panelManager.enable();
        } catch (error) {
            try {
                this._panelManager.disable();
            } catch (cleanupError) {
                logError(cleanupError, 'Panel Windows Like: startup cleanup failed');
            }
            this._panelManager = null;
            this._settings = null;
            throw error;
        }
    }

    disable() {
        this._panelManager?.disable();
        this._panelManager = null;
        this._settings = null;
    }
}
