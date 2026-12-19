export const STYLE_PRESETS = {
    Zorin: {
        'panel-height': 48, 'panel-floating': false,
        'center-taskbar': false, 'center-launcher': false,
        'group-windows': true, 'show-window-titles': false,
        'panel-radius': 12, 'panel-margin': 0,
        'dynamic-transparency': false, 'panel-horizontal-padding': 12,
        'appearance-mode': 'system',
    },
    Cinnamon: {
        'panel-height': 44, 'panel-floating': false,
        'center-taskbar': false, 'center-launcher': false,
        'dynamic-transparency': false,
        'panel-radius': 0, 'panel-margin': 0,
        'panel-horizontal-padding': 12, 'show-window-titles': true,
        'group-windows': false, 'appearance-mode': 'system',
    },
    'Windows 11': {
        'panel-height': 52, 'panel-floating': false,
        'center-taskbar': true, 'center-launcher': true,
        'show-window-titles': false,
        'group-windows': true, 'dynamic-transparency': false,
        'panel-radius': 12, 'panel-margin': 0,
        'panel-horizontal-padding': 12,
        'appearance-mode': 'system',
    },
    macOS: {
        'panel-height': 58, 'panel-floating': true, 'panel-margin': 10,
        'center-launcher': true,
        'panel-radius': 18, 'center-taskbar': true,
        'panel-horizontal-padding': 12, 'group-windows': true,
        'show-window-titles': false,
        'dynamic-transparency': true, 'appearance-mode': 'system',
    },
    Minimal: {
        'panel-height': 42, 'panel-floating': true, 'panel-margin': 8,
        'center-launcher': false,
        'panel-radius': 16, 'dynamic-transparency': true,
        'center-taskbar': false, 'group-windows': true,
        'panel-horizontal-padding': 12,
        'show-window-titles': false, 'appearance-mode': 'system',
    },
};

export function applyStylePreset(settings, values) {
    for (const [key, value] of Object.entries(values)) {
        if (typeof value === 'boolean')
            settings.set_boolean(key, value);
        else if (typeof value === 'number')
            settings.set_int(key, value);
        else
            settings.set_string(key, value);
    }
}
