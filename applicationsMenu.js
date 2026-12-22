import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';

import {
    applyTheme,
    getAccent,
    getFontStyle,
    isDarkColor,
    withAlpha,
} from './appearance.js';
import {
    boxLayoutProps, closeContextMenu, getMonitorScale, getScaleFactor, isContextMenuKey, openContextMenu,
    setScrollChild,
} from './compat.js';
import {parseQuickAction} from './quickActions.js';
import {normalizeSearchText, scanFiles} from './fileSearch.js';

const N_ = x => x;

const CATEGORY_DEFINITIONS = [
    [N_('Favorites'), ['__favorites__'], 'starred-symbolic'],
    [N_('Frequent'), ['__frequent__'], 'document-open-recent-symbolic'],
    [N_('All applications'), null, 'view-app-grid-symbolic'],
    [N_('Accessories'), ['Utility'], 'accessories-text-editor-symbolic'],
    [N_('Graphics'), ['Graphics'], 'applications-graphics-symbolic'],
    [N_('Internet'), ['Network', 'WebBrowser'], 'applications-internet-symbolic'],
    [N_('Games'), ['Game'], 'applications-games-symbolic'],
    [N_('Office'), ['Office'], 'x-office-document-symbolic'],
    [N_('Programming'), ['Development'], 'applications-engineering-symbolic'],
    [N_('Sound & video'), ['Audio', 'Video', 'AudioVideo'], 'applications-multimedia-symbolic'],
    [N_('System'), ['System', 'Settings'], 'preferences-system-symbolic'],
];

export class ApplicationsMenuManager {
    constructor(panel, settings) {
        this._panel = panel;
        this._settings = settings;
        this._overlay = null;
        this._actor = null;
        this._monitorSignal = 0;
        this._searchCloseId = 0;
        this._fileSearchId = 0;
        this._fileSearch = null;
        this._fileQuery = '';
        this._isOpen = false;
        this._powerSignals = [];
        this._powerActionId = 0;
        this._appSystem = Shell.AppSystem.get_default();
        this._installedApps = null;
        this._categoryCache = new Map();
        this._renderedApps = null;
        this._installedSignal = this._appSystem.connect('installed-changed', () => {
            this._installedApps = null;
            this._categoryCache.clear();
            this._renderedApps = null;
            this._refreshApplications();
        });
        this._favoritesSignal = global.settings.connect('changed::favorite-apps', () => {
            this._categoryCache.delete('__favorites__');
            this._refreshApplications();
        });
        this._desktopSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        this._iconThemeSignal = this._desktopSettings.connect(
            'changed::icon-theme', () => {
                this._renderedApps = null;
                this._refreshApplications();
            });
        this._settingSignals = [
            settings.connect('changed::center-taskbar', () => this._position()),
            settings.connect('changed::center-launcher', () => this._position()),
            settings.connect('changed::menu-quick-answers', () => this._refreshApplications()),
            settings.connect('changed::menu-show-frequent', () => {
                if (!this._frequentButton)
                    return;
                const show = settings.get_boolean('menu-show-frequent');
                this._frequentButton.visible = show;
                if (!show && this._selectedCategory?.[1]?.[0] === '__frequent__') {
                    this._selectedCategory = CATEGORY_DEFINITIONS[0];
                    this._syncCategoryStyles();
                    this._refreshApplications();
                }
            }),
        ];
        for (const key of [
            'appearance-mode',
            'panel-background-color',
            'panel-text-color',
            'panel-border-color',
            'panel-accent-color',
            'use-system-accent',
            'menu-width',
            'menu-height',
            'menu-radius',
            'menu-left-margin',
            'menu-bottom-gap',
            'menu-sidebar-width',
            'menu-category-width',
            'menu-column-spacing',
            'menu-item-spacing',
            'menu-item-height',
            'menu-item-padding',
            'menu-icon-size',
            'menu-search-height',
            'menu-application-icon-style',
            'menu-font-family',
            'menu-font-size',
            'menu-font-weight',
        ]) {
            this._settingSignals.push(settings.connect(`changed::${key}`, () => {
                this.updateLayout();
                if (key === 'menu-application-icon-style' ||
                    key === 'menu-icon-size') {
                    this._renderedApps = null;
                    this._refreshApplications();
                }
            }));
        }
    }

    toggle(panel = this._panel) {
        if (this._isOpen && this._panel === panel) {
            this.close();
            return;
        }
        if (this._isOpen)
            this.close();
        this._panel = panel;
        this.open();
    }

    showAllApplications(panel = this._panel) {
        this._panel = panel;
        this.open();
        this._search.set_text('');
        this._selectedCategory = CATEGORY_DEFINITIONS[2];
        this._syncCategoryStyles();
        this._refreshApplications();
    }

    prepare() {
        if (this._actor)
            return;
        this._build();
        this._actor.remove_all_transitions();
        this._actor.set_scale(1, 1);
        this._actor.opacity = 0;
        this._actor.reactive = false;
        this._actor.hide();
        this._overlay.opacity = 0;
        this._overlay.reactive = false;
        this._overlay.can_focus = false;
        this._overlay.hide();
    }

    _build() {
        this._selectedCategory = CATEGORY_DEFINITIONS[0];
        this._sidebarButtons = [];

        this._overlay = new St.Widget({
            name: 'zorin-app-menu-overlay',
            reactive: true,
            can_focus: true,
            visible: true,
        });
        this._overlay.set_position(0, 0);
        this._overlay.set_size(global.stage.width, global.stage.height);
        this._overlay.connect('button-press-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });

        this._actor = new St.BoxLayout({
            name: 'zorin-app-menu',
            style_class: 'zorin-app-menu',
            ...boxLayoutProps(true),
            reactive: true,
            can_focus: true,
        });
        this._actor.connect('key-press-event', (_actor, event) => {
            const state = event.get_state();
            const symbol = event.get_key_symbol();
            if ((state & Clutter.ModifierType.CONTROL_MASK) &&
                symbol >= Clutter.KEY_1 && symbol <= Clutter.KEY_9) {
                const favorites = global.settings.get_strv('favorite-apps');
                const id = favorites[symbol - Clutter.KEY_1];
                if (id) {
                    this._openApp(id);
                    return Clutter.EVENT_STOP;
                }
            }
            if (symbol !== Clutter.KEY_Escape)
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;
        });

        this._actor.add_child(this._createHeader());
        this._actor.add_child(this._createQuickRow());
        const body = this._body = new St.BoxLayout({
            style_class: 'zorin-app-menu-body',
            x_expand: true,
            y_expand: true,
        });
        body.add_child(this._scrollColumn(
            this._createSidebar(), 'zorin-sidebar-scroll'));
        body.add_child(this._scrollColumn(
            this._createCategories(), 'zorin-category-scroll'));
        body.add_child(this._createAppColumn());
        this._actor.add_child(body);
        this._actor.add_child(this._searchAppColumn);
        this._actor.add_child(this._createPowerControls());

        Main.layoutManager.uiGroup.add_child(this._overlay);
        Main.layoutManager.uiGroup.add_child(this._actor);
        this._monitorSignal = Main.layoutManager.connect(
            'monitors-changed', () => {
                this.updateTheme();
                this._position();
            });
        this._position();
        this.updateLayout();
        this._refreshApplications();
    }

    open() {
        this.prepare();
        this._systemActions.forceUpdate();
        this._syncPowerControls();
        Main.overview.hide();
        if (this._search)
            this._search.set_text('');
        this._selectedCategory = CATEGORY_DEFINITIONS[0];
        this._syncCategoryStyles();
        this._refreshApplications();
        this._position();
        this._overlay.show();
        this._actor.show();
        this._overlay.opacity = 255;
        this._overlay.reactive = true;
        this._overlay.can_focus = true;
        this._actor.remove_all_transitions();
        this._actor.set_scale(1, 1);
        this._actor.opacity = 255;
        this._actor.reactive = true;
        this._isOpen = true;
        global.stage.set_key_focus(this._search);
    }

    close() {
        this._destroyAppContextMenu();
        this._queueFileSearch('');
        if (this._search)
            this._search.set_text('');
        if (this._powerActionId) {
            GLib.source_remove(this._powerActionId);
            this._powerActionId = 0;
        }
        if (this._actor) {
            this._actor.opacity = 0;
            this._actor.reactive = false;
            this._actor.hide();
        }
        if (this._overlay) {
            this._overlay.opacity = 0;
            this._overlay.reactive = false;
            this._overlay.can_focus = false;
            this._overlay.hide();
        }
        global.stage.set_key_focus(null);
        this._isOpen = false;
    }

    destroy() {
        this.close();
        for (const [object, id] of this._powerSignals)
            object.disconnect(id);
        this._powerSignals = [];
        this._powerButtons = [];
        this._systemActions = null;
        this._appSystem.disconnect(this._installedSignal);
        global.settings.disconnect(this._favoritesSignal);
        this._installedApps = null;
        this._categoryCache.clear();
        this._renderedApps = null;
        if (this._searchCloseId) {
            GLib.source_remove(this._searchCloseId);
            this._searchCloseId = 0;
        }
        if (this._iconThemeSignal) {
            this._desktopSettings.disconnect(this._iconThemeSignal);
            this._iconThemeSignal = 0;
        }
        if (this._monitorSignal) {
            Main.layoutManager.disconnect(this._monitorSignal);
            this._monitorSignal = 0;
        }
        this._actor?.destroy();
        this._overlay?.destroy();
        this._actor = null;
        this._overlay = null;
        for (const id of this._settingSignals)
            this._settings.disconnect(id);
        this._settingSignals = [];
    }

    updateTheme() {
        if (!this._actor)
            return;
        const palette = applyTheme(this._actor, this._settings,
            `border-radius: ${this._settings.get_int('menu-radius')}px; ` +
            getFontStyle(this._settings, 'menu', getMonitorScale()));
        this._actor.style += ` background-color: ${withAlpha(palette.background, 1)};`;
        const accent = getAccent(this._settings);
        if (this._searchBox) {
            this._searchBox.style =
                `min-height: ${this._settings.get_int('menu-search-height')}px; ` +
                `border-color: ${accent};`;
        }
        if (this._quickIcon)
            this._quickIcon.style = `color: ${accent};`;
        const [parsed, color] = (Clutter.Color ?? Cogl.Color).from_string(accent);
        if (this._search && parsed) {
            this._search.style = `selection-background-color: ${withAlpha(accent, 1)}; ` +
                `selected-color: ${isDarkColor(color) ? '#ffffff' : '#000000'};`;
        }
        for (const button of [...this._sidebarButtons ?? [],
            ...this._appList?.get_children() ?? []])
            this._updateRowHighlight(button);
        this._syncCategoryStyles();
    }

    updateLayout() {
        if (!this._actor)
            return;
        this.updateTheme();
        for (const button of [
            ...(this._categoryButtons ?? []),
            ...(this._sidebarButtons ?? []),
            ...(this._appList?.get_children() ?? []),
            ...(this._searchAppList?.get_children() ?? []),
            ...(this._searchFileList?.get_children() ?? []),
        ]) {
            if (button instanceof St.Button)
                this._styleRow(button);
        }
        this._actor.style =
            `${this._actor.style} border-radius: ${this._settings.get_int('menu-radius')}px;`;
        this._body.style =
            `spacing: ${this._settings.get_int('menu-column-spacing')}px;`;
        this._header.style =
            `padding: 0 ${this._settings.get_int('menu-column-spacing')}px;`;
        this._headerUser.style =
            `min-width: ${this._settings.get_int('menu-sidebar-width')}px; ` +
            `max-width: ${this._settings.get_int('menu-sidebar-width')}px;`;
        this._sidebarScroll.style =
            `min-width: ${this._settings.get_int('menu-sidebar-width')}px; ` +
            `max-width: ${this._settings.get_int('menu-sidebar-width')}px;`;
        this._categoryScroll.style =
            `min-width: ${this._settings.get_int('menu-category-width')}px; ` +
            `max-width: ${this._settings.get_int('menu-category-width')}px;`;
        this._appList.style =
            `spacing: ${this._settings.get_int('menu-item-spacing')}px;`;
        this._searchAppList.style = this._appList.style;
        this._searchFileList.style = this._appList.style;
        this._updateColumnWidths();
        this._syncCategoryStyles();
        this._position();
    }

    _createHeader() {
        const header = this._header = new St.BoxLayout({
            style_class: 'zorin-app-menu-header',
            x_expand: true,
        });
        const realName = GLib.get_real_name();
        const userName = realName && realName !== 'Unknown'
            ? realName
            : GLib.get_user_name();
        const user = this._headerUser = new St.Button({
            style_class: 'zorin-app-menu-user-card',
            can_focus: true,
            x_expand: false,
        });
        const userBox = new St.BoxLayout({x_expand: true});
        userBox.add_child(new St.Icon({
            icon_name: 'avatar-default-symbolic',
            icon_size: 28,
        }));
        userBox.add_child(new St.Label({
            text: userName,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        }));
        userBox.get_last_child().clutter_text.ellipsize = Pango.EllipsizeMode.END;
        user.child = userBox;
        user.connect('clicked', () => this._openApp(
            'gnome-user-accounts-panel.desktop'));
        header.add_child(user);
        header.add_child(this._createSearch());
        return header;
    }

    _scrollColumn(child, styleClass) {
        const scroll = new St.ScrollView({
            style_class: styleClass,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            y_expand: true,
        });
        setScrollChild(scroll, child);
        if (styleClass === 'zorin-sidebar-scroll')
            this._sidebarScroll = scroll;
        else
            this._categoryScroll = scroll;
        return scroll;
    }

    _createSidebar() {
        const sidebar = new St.BoxLayout({
            style_class: 'zorin-app-menu-sidebar',
            ...boxLayoutProps(true),
            y_expand: true,
        });
        const locations = [
            [_('Home'), GLib.get_home_dir(), 'user-home-symbolic'],
            [_('Desktop'), GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP),
                'user-desktop-symbolic'],
            [_('Documents'), GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS),
                'x-office-document-symbolic'],
            [_('Downloads'), GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD),
                'folder-download-symbolic'],
            [_('Music'), GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_MUSIC),
                'folder-music-symbolic'],
            [_('Pictures'), GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES),
                'folder-pictures-symbolic'],
            [_('Videos'), GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_VIDEOS),
                'folder-videos-symbolic'],
        ];
        for (const [label, path, icon] of locations)
            sidebar.add_child(this._sidebarItem(
                label, icon, () => this._openFolder(path)));

        sidebar.add_child(new St.Widget({style_class: 'zorin-menu-divider'}));
        sidebar.add_child(this._sidebarItem(
            _('Software'), 'system-software-install-symbolic',
            () => this._openApp('org.gnome.Software.desktop')));
        sidebar.add_child(this._sidebarItem(
            _('Settings'), 'preferences-system-symbolic',
            () => this._openApp('org.gnome.Settings.desktop')));
        return sidebar;
    }

    _sidebarItem(label, iconName, callback) {
        const button = new St.Button({
            style_class: 'zorin-app-menu-sidebar-item',
            can_focus: true,
            x_expand: true,
            accessible_name: label,
        });
        const box = new St.BoxLayout({
            x_expand: true,
            y_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconBin = new St.Bin({
            style_class: 'zorin-app-menu-icon-bin',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: false,
        });
        iconBin.set_child(new St.Icon({
            icon_name: iconName,
            icon_size: this._settings.get_int('menu-icon-size'),
        }));
        box.add_child(iconBin);
        box.add_child(new St.Label({
            text: label,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        button.child = box;
        box.get_last_child().clutter_text.ellipsize = Pango.EllipsizeMode.END;
        button.y_expand = false;
        button._rowBox = box;
        button._rowIconBin = iconBin;
        this._styleRow(button);
        this._watchRowHighlight(button);
        button.connect('clicked', callback);
        this._sidebarButtons.push(button);
        return button;
    }

    _createCategories() {
        const container = new St.BoxLayout({
            style_class: 'zorin-app-menu-categories',
            ...boxLayoutProps(true),
        });
        this._categoryButtons = [];
        for (const definition of CATEGORY_DEFINITIONS) {
            const [label, categories, iconName] = definition;
            const button = this._sidebarItem(_(label), iconName, () => {
                this._selectedCategory = definition;
                this._syncCategoryStyles();
                this._refreshApplications();
            });
            button._category = categories;
            button.connect('notify::hover', () => {
                if (!button.hover ||
                    button._category === this._selectedCategory[1])
                    return;
                this._selectedCategory = definition;
                this._syncCategoryStyles();
                this._refreshApplications();
            });
            if (categories?.[0] === '__frequent__') {
                this._frequentButton = button;
                button.visible = this._settings.get_boolean('menu-show-frequent');
            }
            container.add_child(button);
            this._categoryButtons.push(button);
        }
        this._syncCategoryStyles();
        return container;
    }

    _syncCategoryStyles() {
        for (const button of this._categoryButtons ?? []) {
            if (button._category === this._selectedCategory[1]) {
                button.add_style_pseudo_class('checked');
            } else {
                button.remove_style_pseudo_class('checked');
            }
            this._updateRowHighlight(button);
        }
    }

    _watchRowHighlight(button) {
        button.connect('notify::hover', () => this._updateRowHighlight(button));
        button.connect('key-focus-in', () => this._updateRowHighlight(button));
        button.connect('key-focus-out', () => this._updateRowHighlight(button));
    }

    _updateRowHighlight(button) {
        if (!(button instanceof St.Button) || !button._baseRowStyle)
            return;
        const selected = button.has_style_pseudo_class('checked');
        const highlighted = selected || button.hover || button.has_key_focus();
        const accent = getAccent(this._settings);
        button.style = button._baseRowStyle;
        if (highlighted) {
            button.style += `background-color: ${withAlpha(accent, selected ? 0.24 : 0.18)}; ` +
                `box-shadow: inset 3px 0 0 ${accent};`;
        }
    }

    _createAppColumn() {
        const column = this._appColumn = new St.BoxLayout({
            style_class: 'zorin-app-menu-app-column',
            ...boxLayoutProps(true),
            x_expand: true,
            y_expand: true,
        });
        this._appList = new St.BoxLayout({
            style_class: 'zorin-app-list',
            ...boxLayoutProps(true),
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        const scroll = new St.ScrollView({
            style_class: 'zorin-app-list-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });
        setScrollChild(scroll, this._appList);
        column.add_child(scroll);
        this._appScroll = scroll;

        this._searchAppList = new St.BoxLayout({
            ...boxLayoutProps(true),
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        const searchScroll = new St.ScrollView({
            style_class: 'zorin-app-list-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            x_expand: true,
            y_expand: true,
        });
        this._searchFileList = new St.BoxLayout({
            ...boxLayoutProps(true),
        });
        const results = new St.BoxLayout({
            style_class: 'zorin-app-list',
            ...boxLayoutProps(true),
        });
        results.add_child(this._searchAppList);
        results.add_child(this._searchFileList);
        setScrollChild(searchScroll, results);
        this._searchAppColumn = new St.BoxLayout({
            style_class: 'zorin-app-menu-app-column',
            ...boxLayoutProps(true),
            x_expand: true,
            y_expand: true,
        });
        this._searchAppColumn.add_child(searchScroll);
        this._searchAppScroll = searchScroll;
        this._searchAppColumn.hide();
        return column;
    }

    _queueSearchClose() {
        if (this._searchCloseId)
            return;
        this._searchCloseId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._searchCloseId = 0;
            Main.overview.hide();
            this.close();
            return GLib.SOURCE_REMOVE;
        });
    }

    _createSearch() {
        const box = this._searchBox = new St.BoxLayout({
            style_class: 'zorin-app-menu-search-box',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(new St.Icon({
            icon_name: 'edit-find-symbolic',
            icon_size: 18,
        }));
        this._search = new St.Entry({
            style_class: 'zorin-app-menu-search',
            hint_text: _('Search apps and files, or type www:'),
            can_focus: true,
            x_expand: true,
        });
        this._search.clutter_text.connect('key-focus-in',
            () => box.add_style_pseudo_class('focus'));
        this._search.clutter_text.connect('key-focus-out',
            () => box.remove_style_pseudo_class('focus'));
        const clearIcon = new St.Icon({
            style_class: 'zorin-app-menu-search-clear',
            icon_name: 'edit-clear-symbolic',
            icon_size: 16,
        });
        this._search.connect('notify::text', () => {
            this._search.set_secondary_icon(
                this._search.get_text() ? clearIcon : null);
            this._refreshApplications();
        });
        this._search.connect(
            'secondary-icon-clicked', () => this._search.set_text(''));
        this._search.connect('key-press-event', (_actor, event) => {
            const symbol = event.get_key_symbol();
            if (symbol === Clutter.KEY_Return ||
                symbol === Clutter.KEY_KP_Enter) {
                if (this._quickAction) {
                    this._runQuickAction();
                    return Clutter.EVENT_STOP;
                }
                const first = this._firstSearchResult();
                if (first?._zorinActivate) {
                    first._zorinActivate();
                    return Clutter.EVENT_STOP;
                }
            } else if (symbol === Clutter.KEY_Down &&
                       (this._searchAppColumn.visible || this._quickRow.visible)) {
                const first = this._firstSearchResult() ?? (this._quickRow.visible ? this._quickRow : null);
                if (first) {
                    first.grab_key_focus();
                    return Clutter.EVENT_STOP;
                }
            } else if (symbol === Clutter.KEY_Escape) {
                this.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        box.add_child(this._search);
        return box;
    }

    _createQuickRow() {
        this._quickIcon = new St.Icon({
            style_class: 'zorin-quick-icon',
            icon_size: 22,
        });
        this._quickLabel = new St.Label({
            style_class: 'zorin-quick-label',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._quickHint = new St.Label({
            style_class: 'zorin-quick-hint',
            y_align: Clutter.ActorAlign.CENTER,
        });
        const content = new St.BoxLayout({x_expand: true});
        content.add_child(this._quickIcon);
        content.add_child(this._quickLabel);
        content.add_child(this._quickHint);
        this._quickRow = new St.Button({
            style_class: 'zorin-quick-row',
            can_focus: true,
            x_expand: true,
            child: content,
            visible: false,
        });
        this._quickRow.connect('clicked', () => this._runQuickAction());
        return this._quickRow;
    }

    _updateQuickRow(text) {
        const isGoogle = /^www:/i.test(text);
        this._quickAction = this._settings.get_boolean('menu-quick-answers') || isGoogle
            ? parseQuickAction(text)
            : null;
        const action = this._quickAction;
        if (!action) {
            this._quickRow.hide();
            return;
        }
        const presentation = {
            math: ['accessories-calculator-symbolic', action.text, _('Enter to copy')],
            units: ['accessories-calculator-symbolic', action.text, _('Enter to copy')],
            command: ['utilities-terminal-symbolic', action.text, _('Enter to run')],
            web: ['web-browser-symbolic', _('Search the web for "%s"').format(action.text), _('Enter to open')],
            google: ['web-browser-symbolic', _('Search Google for "%s"').format(action.text), _('Enter to open')],
        }[action.type];
        [this._quickIcon.icon_name, this._quickLabel.text, this._quickHint.text] = presentation;
        this._quickRow.show();
    }

    _runQuickAction() {
        const action = this._quickAction;
        if (!action)
            return;
        try {
            const context = global.create_app_launch_context(0, -1);
            if (action.type === 'math' || action.type === 'units') {
                St.Clipboard.get_default().set_text(
                    St.ClipboardType.CLIPBOARD, action.value);
            } else if (action.type === 'command') {
                Gio.AppInfo.create_from_commandline(
                    action.value, null, Gio.AppInfoCreateFlags.NONE)
                    .launch([], context);
            } else if (action.type === 'google') {
                Gio.AppInfo.launch_default_for_uri(action.value, context);
            } else {
                Gio.AppInfo.launch_default_for_uri(
                    `https://duckduckgo.com/?q=${encodeURIComponent(action.value)}`,
                    context);
            }
        } catch (error) {
            logError(error, 'Zorin Style Panel quick action failed');
        }
        this._queueSearchClose();
    }

    _refreshApplications() {
        if (!this._appList)
            return;
        const query = this._search?.get_text().trim() ?? '';
        this._updateQuickRow(query);
        const web = /^www:/i.test(query);
        this._queueFileSearch(!this._quickAction && !web ? query : '');
        if (query.length > 0) {
            this._body.hide();
            this._searchAppColumn.visible = !web;
            const apps = web ? [] : this._getSearchApplications(query);
            if (this._renderedSearchApps?.length === apps.length &&
                this._renderedSearchApps.every((app, index) => app === apps[index]))
                return;
            this._renderedSearchApps = apps;
            this._searchAppList.destroy_all_children();
            this._searchAppScroll.vadjustment.value = 0;
            for (const app of apps)
                this._searchAppList.add_child(this._createAppItem(app));
            return;
        }

        this._searchAppColumn?.hide();
        this._body.show();
        const apps = this._getCategoryApplications();
        if (this._renderedApps?.length === apps.length &&
            this._renderedApps.every((app, index) => app === apps[index]))
            return;
        this._renderedApps = apps;
        this._appList.destroy_all_children();
        this._appScroll.vadjustment.value = 0;

        if (apps.length === 0) {
            this._appList.add_child(new St.Label({
                style_class: 'zorin-app-list-empty',
                text: _('No applications'),
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                y_expand: true,
            }));
            return;
        }

        for (const app of apps)
            this._appList.add_child(this._createAppItem(app));
    }

    _firstSearchResult() {
        return this._searchAppList.get_first_child() ??
            this._searchFileList.get_children().find(child => child instanceof St.Button);
    }

    _queueFileSearch(query) {
        if (query === this._fileQuery)
            return;
        this._fileQuery = query;
        if (this._fileSearchId) {
            GLib.source_remove(this._fileSearchId);
            this._fileSearchId = 0;
        }
        this._fileSearch?.cancel();
        this._fileSearch = null;
        this._searchFileList.destroy_all_children();
        if (!query)
            return;
        this._showFileSearchMessage(_('Searching files…'));
        this._fileSearchId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._fileSearchId = 0;
            this._requestFileResults(query);
            return GLib.SOURCE_REMOVE;
        });
    }

    _showFileSearchMessage(text) {
        this._searchFileList.add_child(new St.Label({
            style_class: 'zorin-app-list-empty',
            text,
            x_align: Clutter.ActorAlign.CENTER,
        }));
    }

    _requestIndexedFiles(query, cancellable) {
        return new Promise((resolve, reject) => {
            Gio.DBus.session.call('org.gnome.Nautilus', '/org/gnome/Nautilus/SearchProvider',
                'org.gnome.Shell.SearchProvider2', 'GetInitialResultSet',
                new GLib.Variant('(as)', [query.split(/\s+/)]), new GLib.VariantType('(as)'),
                Gio.DBusCallFlags.NONE, 8000, cancellable, (bus, result) => {
                    try {
                        resolve(bus.call_finish(result).deepUnpack()[0]);
                    } catch (error) {
                        reject(error);
                    }
                });
        });
    }

    async _requestFileResults(query) {
        const request = this._fileSearch = new Gio.Cancellable();
        const [indexed, scanned] = await Promise.allSettled([
            this._requestIndexedFiles(query, request),
            scanFiles(query, request),
        ]);
        if (this._fileSearch !== request)
            return;
        this._fileSearch = null;
        if (indexed.status === 'rejected' && scanned.status === 'rejected') {
            this._searchFileList.destroy_all_children();
            this._showFileSearchMessage(_('File search unavailable'));
            logError(scanned.reason, 'Zorin Style Panel: file search failed');
            return;
        }
        this._showFileResults([
            ...indexed.value ?? [],
            ...scanned.value ?? [],
        ]);
    }

    _showFileResults(entries) {
        this._searchFileList.destroy_all_children();
        const seen = new Set();
        const files = [];
        for (const entry of entries) {
            const result = typeof entry === 'string'
                ? {file: entry.startsWith('file://') ? Gio.File.new_for_uri(entry) : null}
                : entry;
            const uri = result.file?.is_native() ? result.file.get_uri() : null;
            if (!uri || seen.has(uri))
                continue;
            seen.add(uri);
            files.push(result);
            if (files.length === 20)
                break;
        }
        if (files.length === 0) {
            if (!this._searchAppList.get_first_child())
                this._showFileSearchMessage(_('No matching apps or files'));
            return;
        }
        this._showFileSearchMessage(_('Files'));
        for (const {file, icon: gicon} of files) {
            const name = GLib.filename_display_basename(file.get_path());
            const icon = gicon
                ? new St.Icon({gicon})
                : new St.Icon({icon_name: 'text-x-generic-symbolic'});
            this._searchFileList.add_child(this._createResultRow(
                name, file.get_parse_name(), icon, () => {
                    try {
                        Gio.AppInfo.launch_default_for_uri(file.get_uri(),
                            global.create_app_launch_context(0, -1));
                        this.close();
                    } catch (error) {
                        Main.notifyError(_('Could not open file'), error.message);
                    }
                }));
        }
    }

    _getCategoryApplications() {
        const installed = this._getInstalledApplications();
        const categories = this._selectedCategory?.[1];
        const key = categories?.join(';') ?? '__all__';
        if (key === '__frequent__') {
            const ids = Shell.AppUsage.get_default().get_most_used()
                .slice(0, 12).map(app => app.get_id());
            return installed.filter(app => ids.includes(app.get_id()))
                .sort((a, b) => ids.indexOf(a.get_id()) - ids.indexOf(b.get_id()));
        }
        if (!this._categoryCache.has(key)) {
            this._categoryCache.set(key, installed.filter(info =>
                this._matchesCategory(info)));
        }
        return this._categoryCache.get(key);
    }

    _getInstalledApplications() {
        this._installedApps ??= this._appSystem.get_installed()
            .filter(info => info.should_show())
            .sort((a, b) => a.get_name().localeCompare(b.get_name()));
        return this._installedApps;
    }

    _getSearchApplications(query) {
        const normalize = normalizeSearchText;
        const phrase = normalize(query);
        if (!phrase)
            return [];
        const terms = phrase.split(' ');
        const matches = [];
        for (const app of this._getInstalledApplications()) {
            const name = normalize(app.get_name());
            let rank;
            if (name === phrase)
                rank = 0;
            else if (name.startsWith(phrase))
                rank = 1;
            else if (terms.every(term => name.includes(term)))
                rank = 2;
            else {
                const details = normalize([
                    name, app.get_description?.(), app.get_id(),
                    app.get_categories?.(), ...(app.get_keywords?.() ?? []),
                ].join(' '));
                if (!terms.every(term => details.includes(term)))
                    continue;
                rank = 3;
            }
            matches.push({app, rank});
        }
        return matches.sort((a, b) => a.rank - b.rank).slice(0, 100).map(({app}) => app);
    }

    _matchesCategory(app) {
        const categories = this._selectedCategory?.[1];
        if (!categories)
            return true;
        if (categories[0] === '__favorites__') {
            return global.settings.get_strv('favorite-apps')
                .includes(app.get_id());
        }
        const appCategories = app.get_categories()?.split(';') ?? [];
        return categories.some(category => appCategories.includes(category));
    }

    _createAppItem(appInfo) {
        const button = this._createResultRow(appInfo.get_name(),
            appInfo.get_description?.() ?? '', this._createApplicationIcon(appInfo), () => {
                this.close();
                const app = Shell.AppSystem.get_default().lookup_app(appInfo.get_id());
                if (app)
                    app.activate();
                else
                    appInfo.launch([], global.create_app_launch_context(0, -1));
            });
        button.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== Clutter.BUTTON_SECONDARY)
                return Clutter.EVENT_PROPAGATE;
            this._openAppContextMenu(button, appInfo, event);
            return Clutter.EVENT_STOP;
        });
        button.connect('key-press-event', (_actor, event) => {
            if (!isContextMenuKey(event))
                return Clutter.EVENT_PROPAGATE;
            this._openAppContextMenu(button, appInfo, event);
            return Clutter.EVENT_STOP;
        });
        return button;
    }

    _createResultRow(name, descriptionText, icon, activate) {
        const button = new St.Button({
            style_class: 'zorin-app-menu-item',
            can_focus: true,
            x_expand: true,
            accessible_name: name,
        });
        const box = new St.BoxLayout({
            x_expand: true,
            y_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const iconBin = new St.Bin({
            style_class: 'zorin-app-menu-icon-bin',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            y_expand: false,
        });
        iconBin.set_child(icon);
        box.add_child(iconBin);
        const text = new St.BoxLayout({
            ...boxLayoutProps(true),
            x_expand: true,
            y_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const title = new St.Label({
            text: name,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'zorin-app-menu-item-title',
        });
        title.clutter_text.set_line_wrap(false);
        title.clutter_text.ellipsize = 3;
        text.add_child(title);
        if (descriptionText) {
            const description = new St.Label({
                text: descriptionText,
                x_expand: true,
                style_class: 'zorin-app-menu-item-description',
            });
            description.clutter_text.set_line_wrap(false);
            description.clutter_text.ellipsize = 3;
            text.add_child(description);
        }
        box.add_child(text);
        button.child = box;
        button._isAppItem = true;
        button.y_expand = false;
        button._rowBox = box;
        button._rowIconBin = iconBin;
        this._styleRow(button);
        this._watchRowHighlight(button);
        button._zorinActivate = activate;
        button.connect('clicked', activate);
        return button;
    }

    _styleRow(button) {
        const rowHeight = button._isAppItem
            ? this._settings.get_int('menu-item-height')
            : Math.min(38, this._settings.get_int('menu-item-height'));
        button.style =
            `min-height: ${rowHeight}px; ` +
            `max-height: ${rowHeight}px; ` +
            `height: ${rowHeight}px; ` +
            `padding-left: ${this._settings.get_int('menu-item-padding')}px; ` +
            `padding-right: ${this._settings.get_int('menu-item-padding')}px; ` +
            `spacing: ${this._settings.get_int('menu-item-spacing')}px;`;
        if (button._isAppItem && this._appColumnWidth) {
            const rowWidth = this._appColumnWidth - 12;
            button.style +=
                ` min-width: ${rowWidth}px;` +
                ` max-width: ${rowWidth}px;`;
            button.set_size(rowWidth, rowHeight);
        } else {
            button.set_height(rowHeight);
        }
        if (button._rowBox) {
            button._rowBox.style =
                `spacing: ${this._settings.get_int('menu-item-spacing')}px;`;
        }
        if (button._rowIconBin) {
            const iconSize = Math.min(
                this._settings.get_int('menu-icon-size'),
                Math.max(16, rowHeight - 18));
            button._rowIconBin.style =
                `min-width: ${iconSize + 8}px; ` +
                `max-width: ${iconSize + 8}px; ` +
                `min-height: ${iconSize + 8}px;`;
            const icon = button._rowIconBin.child;
            if (icon)
                icon.icon_size = iconSize;
        }
        button._baseRowStyle = button.style;
        this._updateRowHighlight(button);
    }

    _openAppContextMenu(button, appInfo, event) {
        this._destroyAppContextMenu();
        const menu = new PopupMenu.PopupMenu(button, 0.5, St.Side.LEFT);
        const pinned = global.settings.get_strv('favorite-apps').includes(appInfo.get_id());
        menu.addAction(pinned ? _('Remove from panel') : _('Add to panel'),
            () => this._toggleFavorite(appInfo));
        Main.layoutManager.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        const manager = new PopupMenu.PopupMenuManager(button);
        manager.addMenu(menu);
        this._appContextMenu = {menu, manager};
        button.connect('destroy', () => {
            if (this._appContextMenu?.menu === menu)
                this._destroyAppContextMenu();
        });
        openContextMenu(menu, manager, event);
    }

    _destroyAppContextMenu() {
        if (!this._appContextMenu)
            return;
        const {menu, manager} = this._appContextMenu;
        this._appContextMenu = null;
        closeContextMenu(menu);
        manager.removeMenu(menu);
        menu.destroy();
    }

    _createApplicationIcon(appInfo) {
        const size = Math.min(
            this._settings.get_int('menu-icon-size'),
            Math.max(16, this._settings.get_int('menu-item-height') - 18));
        if (this._settings.get_string('menu-application-icon-style') === 'system')
            return new St.Icon({gicon: appInfo.get_icon(), icon_size: size});

        const icon = appInfo.get_icon();
        const names = icon instanceof Gio.ThemedIcon ? icon.get_names() : [];
        const base = names.find(name => name && !name.endsWith('-symbolic'));
        return new St.Icon({
            icon_name: base ? `${base}-symbolic` : 'application-x-executable-symbolic',
            fallback_icon_name: base || 'application-x-executable',
            icon_size: size,
        });
    }

    _toggleFavorite(appInfo) {
        const favorites = new Gio.Settings({schema_id: 'org.gnome.shell'})
            .get_strv('favorite-apps');
        const id = appInfo.get_id();
        if (!id)
            return;
        const next = favorites.includes(id)
            ? favorites.filter(item => item !== id)
            : [...favorites, id];
        global.settings.set_strv('favorite-apps', next);
    }

    _openFolder(path) {
        this.close();
        if (!path)
            return;
        const uri = Gio.File.new_for_path(path).get_uri();
        Gio.AppInfo.launch_default_for_uri(
            uri, global.create_app_launch_context(0, -1), null);
    }

    _openApp(id) {
        this.close();
        const app = Shell.AppSystem.get_default().lookup_app(id);
        app?.activate();
    }

    _createPowerControls() {
        const section = new St.BoxLayout({
            style_class: 'zorin-power-controls',
            ...boxLayoutProps(true),
            x_expand: true,
        });
        const row = new St.BoxLayout({style_class: 'zorin-power-row', x_expand: true});
        section.add_child(row);
        this._systemActions = SystemActions.getDefault();
        this._powerButtons = [];
        const definitions = [
            [_('Suspend'), 'media-playback-pause-symbolic', 'canSuspend',
                'can-suspend', 'activateSuspend'],
            [_('Restart…'), 'system-reboot-symbolic', 'canRestart',
                'can-restart', 'activateRestart'],
            [_('Power Off…'), 'system-shutdown-symbolic', 'canPowerOff',
                'can-power-off', 'activatePowerOff'],
            [_('Log Out…'), 'system-log-out-symbolic', 'canLogout',
                'can-logout', 'activateLogout'],
        ];
        for (const [label, icon, capability, property, method] of definitions) {
            const button = new St.Button({
                style_class: 'zorin-power-button',
                accessible_name: label,
                can_focus: true,
                x_expand: true,
                track_hover: true,
            });
            const content = new St.BoxLayout({
                style_class: 'zorin-power-button-content',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            content.add_child(new St.Icon({
                icon_name: icon,
                icon_size: 16,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            content.add_child(new St.Label({
                text: label,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            button.child = content;
            button.connect('clicked', () =>
                this._runPowerAction(this._systemActions, capability, method));
            row.add_child(button);
            this._powerButtons.push({button, capability, label});
            this._powerSignals.push([this._systemActions,
                this._systemActions.connect(`notify::${property}`,
                    () => this._syncPowerControls())]);
        }
        this._syncPowerControls();
        return section;
    }

    _syncPowerControls() {
        for (const {button, capability, label} of this._powerButtons ?? []) {
            const available = this._systemActions[capability];
            button.reactive = available;
            button.can_focus = available;
            button.opacity = available ? 255 : 110;
            button.accessible_name = available
                ? label : `${label}: ${_('Unavailable in this session')}`;
        }
    }

    _runPowerAction(actions, capability, method) {
        if (this._powerActionId)
            return;
        this._powerActionId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._powerActionId = 0;
            if (!actions[capability]) {
                this._syncPowerControls();
                Main.notify(_('Power'), _('This action is unavailable in the current session.'));
                return GLib.SOURCE_REMOVE;
            }
            this.close();
            actions[method]();
            return GLib.SOURCE_REMOVE;
        });
    }

    _position() {
        if (!this._actor)
            return;
        const monitor = Main.layoutManager.findMonitorForActor(this._panel);
        if (!monitor)
            return;
        const position = this._settings.get_string('panel-position');
        const vertical = position === 'left' || position === 'right';
        const scale = getScaleFactor();
        const gap = this._settings.get_int('menu-bottom-gap') * scale;
        const width = Math.min(
            this._settings.get_int('menu-width') * scale,
            monitor.width - (vertical ? this._panel.width : 0) - 24 * scale);
        const height = Math.min(
            this._settings.get_int('menu-height') * scale,
            monitor.height - (vertical ? 0 : this._panel.height) - 32 * scale);
        this._actor.set_size(width, height);
        this._updateColumnWidths(width / scale);
        let x = monitor.x + this._settings.get_int('menu-left-margin') * scale;
        if (!vertical && this._settings.get_boolean('center-taskbar') &&
            this._settings.get_boolean('center-launcher'))
            x = Math.round(monitor.x + (monitor.width - width) / 2);
        let y = this._panel.y - height - gap;
        if (position === 'top')
            y = this._panel.y + this._panel.height + gap;
        else if (position === 'left') {
            x = this._panel.x + this._panel.width + gap;
            y = monitor.y + 12 * scale;
        } else if (position === 'right') {
            x = this._panel.x - width - gap;
            y = monitor.y + 12 * scale;
        }
        x = Math.max(
            monitor.x + 12 * scale,
            Math.min(x, monitor.x + monitor.width - width - 12 * scale));
        y = Math.max(
            monitor.y + 12 * scale,
            Math.min(y, monitor.y + monitor.height - height - 12 * scale));
        this._actor.set_position(x, y);
        this._overlay.set_position(0, 0);
        this._overlay.set_size(global.stage.width, global.stage.height);
    }

    _updateColumnWidths(menuWidth = this._actor?.width / getScaleFactor()) {
        if (!menuWidth || !this._appColumn)
            return;
        const spacing = this._settings.get_int('menu-column-spacing');
        const bodyPadding = 20;
        const sideLimit = Math.max(80, Math.floor((menuWidth - bodyPadding - spacing * 2 - 180) / 2));
        const sidebarWidth = Math.min(this._settings.get_int('menu-sidebar-width'), sideLimit);
        const categoryWidth = Math.min(this._settings.get_int('menu-category-width'), sideLimit);
        this._headerUser.style = `min-width: ${sidebarWidth}px; max-width: ${sidebarWidth}px;`;
        this._sidebarScroll.style = `min-width: ${sidebarWidth}px; max-width: ${sidebarWidth}px;`;
        this._categoryScroll.style = `min-width: ${categoryWidth}px; max-width: ${categoryWidth}px;`;
        const appWidth = Math.max(
            140,
            menuWidth - sidebarWidth - categoryWidth -
                spacing * 2 - bodyPadding);
        this._appColumn.style =
            `min-width: ${appWidth}px; max-width: ${appWidth}px;`;
        this._appColumnWidth = appWidth;
        for (const child of [
            ...(this._appList?.get_children() ?? []),
            ...(this._searchAppList?.get_children() ?? []),
            ...(this._searchFileList?.get_children() ?? []),
        ]) {
            if (child instanceof St.Button)
                this._styleRow(child);
        }
    }
}
