import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import St from 'gi://St';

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
    return St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK
        ? 'dark'
        : 'light';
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
    return settings.get_string('panel-accent-color');
}

export function withAlpha(css, alpha) {
    const [ok, color] = (Clutter.Color ?? Cogl.Color).from_string(css);
    if (!ok)
        return css;
    return `rgba(${color.red}, ${color.green}, ${color.blue}, ${alpha})`;
}

export function getPalette(settings) {
    const mode = settings.get_string('appearance-mode');
    if (mode === 'custom') {
        const background = safeCssColor(
            settings.get_string('panel-background-color'),
            PALETTES.light.background);
        const [parsed, color] = (Clutter.Color ?? Cogl.Color).from_string(background);
        return {
            background,
            text: safeCssColor(
                settings.get_string('panel-text-color'),
                PALETTES.light.text),
            border: safeCssColor(
                settings.get_string('panel-border-color'),
                PALETTES.light.border),
            accent: safeCssColor(
                settings.get_string('panel-accent-color'),
                PALETTES.light.accent),
            dark: parsed ? isDarkColor(color) : getSystemTheme() === 'dark',
        };
    }

    const theme = mode === 'system' ? getSystemTheme() : mode;
    return {...PALETTES[theme] ?? PALETTES.light, dark: theme === 'dark'};
}

export function isDarkColor(color) {
    const linear = channel => {
        const value = channel / 255;
        return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = 0.2126 * linear(color.red) +
        0.7152 * linear(color.green) +
        0.0722 * linear(color.blue);
    return luminance <= 0.179;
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
