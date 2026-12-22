import {statusToneFor} from '../statusTones.js';

function equal(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message}: expected ${expected}, received ${actual}`);
}

equal(statusToneFor('battery-level-50-charging-symbolic'), 'charging', 'charging battery');
equal(statusToneFor('battery-level-100-charged-symbolic'), 'charging', 'charged battery');
equal(statusToneFor('battery-level-10-symbolic'), 'critical', 'critical battery');
equal(statusToneFor('battery-level-100-symbolic'), null, 'full battery is not critical');
equal(statusToneFor('battery-level-20-symbolic'), 'warning', 'low battery');
equal(statusToneFor('battery-level-60-symbolic'), null, 'normal battery');
equal(statusToneFor('bluetooth-active-symbolic'), 'bluetooth-connected', 'bluetooth device');
equal(statusToneFor('bluetooth-disabled-symbolic'), 'off', 'bluetooth off');
equal(statusToneFor('network-wireless-signal-good-symbolic'), 'network', 'wifi connected');
equal(statusToneFor('network-wireless-signal-none-symbolic'), 'off', 'wifi without signal');
equal(statusToneFor('network-wired-acquiring-symbolic'), 'warning', 'network connecting');
equal(statusToneFor('network-offline-symbolic'), 'off', 'network offline');
equal(statusToneFor('audio-volume-muted-symbolic'), 'off', 'muted volume');
equal(statusToneFor('audio-volume-high-symbolic'), null, 'normal volume');
equal(statusToneFor(null), null, 'missing icon');

print('statusTones: ok');
