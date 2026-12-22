// Maps status icon names to colour tones so device state reads at a glance.
export const STATUS_TONES = [
    'bluetooth', 'bluetooth-connected', 'network', 'charging',
    'warning', 'critical', 'off',
];

const TONE_CLASSES = STATUS_TONES.map(tone => `pwl-tone-${tone}`);

export function statusToneFor(iconName) {
    const name = (iconName ?? '').toLowerCase();
    if (!name)
        return null;
    if (name.startsWith('battery')) {
        if (/charging|charged|plugged-in/.test(name))
            return 'charging';
        if (/caution|empty|battery-level-(0|10)-/.test(name))
            return 'critical';
        if (/battery-low|battery-level-20-/.test(name))
            return 'warning';
        return null;
    }
    if (name.startsWith('bluetooth')) {
        if (/disabled|disconnected/.test(name))
            return 'off';
        // Shell only shows its Bluetooth indicator while a device is connected.
        return name.startsWith('bluetooth-active') ? 'bluetooth-connected' : 'bluetooth';
    }
    if (/^network-(vpn|wireless|wired|cellular|mobile)/.test(name) ||
        name.startsWith('network-transmit-receive') || name.startsWith('network-offline')) {
        if (/offline|disabled|disconnected|no-route|error|signal-none/.test(name))
            return 'off';
        if (/acquiring|transmit-receive/.test(name))
            return 'warning';
        return 'network';
    }
    if (/^(audio-volume|microphone-sensitivity)-muted|^microphone-disabled/.test(name))
        return 'off';
    if (name.startsWith('airplane-mode'))
        return 'warning';
    return null;
}

export function applyStatusTone(actor, tone) {
    for (const styleClass of TONE_CLASSES) {
        if (styleClass !== `pwl-tone-${tone}`)
            actor.remove_style_class_name(styleClass);
    }
    if (tone)
        actor.add_style_class_name(`pwl-tone-${tone}`);
}
