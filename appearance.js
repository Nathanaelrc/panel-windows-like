import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {formatPx, snapLength} from './pixelGrid.js';

const PALETTES = {
    light: {
        background: 'rgba(247, 248, 250, 0.97)',
        text: '#242830',
        border: 'rgba(22, 27, 35, 0.16)',
        accent: '#397fc4',
    },
    dark: {
        background: 'rgba(22, 27, 35, 0.97)',
        text: '#f7f8fa',
        border: 'rgba(255, 255, 255, 0.18)',
        accent: '#62a8ff',
    },
};

export function getSystemTheme() {
    const settings = getDesktopSettings();
    if (settings.settings_schema.has_key('color-scheme')) {
        const preference = settings.get_string('color-scheme');
        if (preference === 'prefer-dark')
            return 'dark';
        if (preference === 'prefer-light')
            return 'light';
    }
    if (settings.settings_schema.has_key('gtk-theme'))
        return /dark/i.test(settings.get_string('gtk-theme')) ? 'dark' : 'light';
    const scheme = St.Settings.get().color_scheme;
    if (scheme === St.SystemColorScheme.PREFER_DARK)
        return 'dark';
    if (scheme === St.SystemColorScheme.PREFER_LIGHT)
        return 'light';
    const background = Main.panel?.get_theme_node().get_background_color();
    if (background?.alpha > 0)
        return isDarkColor(background) ? 'dark' : 'light';
    return 'light';
}

const ACCENTS = {
    blue: '#3584e4', teal: '#2190a4', green: '#3a944a', yellow: '#c88800',
    orange: '#ed5b00', red: '#e62d42', pink: '#d56199', purple: '#9141ac',
    slate: '#6f8396',
};

let desktopSettings = null;

// 'accent-color' only exists on GNOME 47+; older schemas must not crash.
export function getDesktopSettings() {
    if (!desktopSettings) {
        desktopSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
    }
    return desktopSettings;
}

export function releaseDesktopSettings() {
    desktopSettings = null;
}

export function getSystemAccent() {
    const settings = getDesktopSettings();
    if (!settings.settings_schema.has_key('accent-color'))
        return null;
    return ACCENTS[settings.get_string('accent-color')] ?? null;
}

export function getAccent(settings) {
    if (settings.get_boolean('use-system-accent')) {
        const accent = getSystemAccent();
        if (accent)
            return accent;
    }
    return safeCssColor(settings.get_string('panel-accent-color'), PALETTES.light.accent);
}

export function withAlpha(css, alpha) {
    const [ok, color] = (Clutter.Color ?? Cogl.Color).from_string(css);
    if (!ok)
        return css;
    return `rgba(${color.red}, ${color.green}, ${color.blue}, ${alpha})`;
}

export function getFontStyle(settings, prefix, scale = 1) {
    const family = (settings.get_string(`${prefix}-font-family`)
        .replace(/[\r\n\f]/g, ' ').trim() || 'Sans').replace(/["\\]/g, '\\$&');
    const size = settings.get_int(`${prefix}-font-size`);
    const configuredWeight = settings.get_string(`${prefix}-font-weight`);
    const weight = /^(?:300|400|500|600|700|800|900|normal|bold)$/.test(configuredWeight)
        ? configuredWeight
        : '400';
    return `font-family: "${family}"; ` +
        `font-size: ${formatPx(snapLength(size, scale))}; ` +
        `font-weight: ${weight};`;
}

export function getPalette(settings) {
    const mode = settings.get_string('appearance-mode');
    if (mode === 'custom') {
        const background = safeCssColor(
            settings.get_string('panel-background-color'),
            PALETTES.light.background);
        const [parsed, color] = (Clutter.Color ?? Cogl.Color).from_string(background);
        const dark = parsed ? isDarkColor(color) : getSystemTheme() === 'dark';
        const palette = dark ? PALETTES.dark : PALETTES.light;
        let text = safeCssColor(settings.get_string('panel-text-color'), palette.text);
        const [textParsed, textColor] = (Clutter.Color ?? Cogl.Color).from_string(text);
        if (textParsed && parsed &&
            (textColor.alpha < 255 || contrastRatio(color, textColor) < 4.5))
            text = dark ? '#ffffff' : '#000000';
        return {
            background,
            text,
            border: safeCssColor(
                settings.get_string('panel-border-color'),
                PALETTES.light.border),
            accent: safeCssColor(
                settings.get_string('panel-accent-color'),
                PALETTES.light.accent),
            dark,
        };
    }

    const theme = mode === 'system' ? getSystemTheme() : mode;
    return {...PALETTES[theme] ?? PALETTES.light, dark: theme === 'dark'};
}

function luminance(color) {
    const linear = channel => {
        const value = channel / 255;
        return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(color.red) +
        0.7152 * linear(color.green) +
        0.0722 * linear(color.blue);
}

export function contrastRatio(first, second) {
    const a = luminance(first);
    const b = luminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function isDarkColor(color) {
    return luminance(color) <= 0.179;
}

export function applyTheme(actor, settings, extraStyle = '') {
    const palette = getPalette(settings);
    actor.remove_style_class_name('zorin-theme-light');
    actor.remove_style_class_name('zorin-theme-dark');
    actor.add_style_class_name(
        palette.dark ? 'zorin-theme-dark' : 'zorin-theme-light');
    actor.style =
        `${extraStyle} ` +
        `background-color: ${palette.background}; ` +
        `color: ${palette.text}; ` +
        `border-color: ${palette.border};`;
    return palette;
}

function safeCssColor(value, fallback) {
    const color = value.trim();
    if (/^(#[0-9a-f]{3,8}|rgba?\([^()]+\)|hsla?\([^()]+\)|[a-z]+)$/i.test(color))
        return color;
    return fallback;
}
