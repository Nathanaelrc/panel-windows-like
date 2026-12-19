import os
import time

from gi.repository import Gio, GLib


test_dir = os.environ.get('TEST_DIR')
if not test_dir or os.environ.get('XDG_CONFIG_HOME') != test_dir + '/config':
    raise RuntimeError('Run through tests/statusArea.test.sh in its isolated session')

scale = float(os.environ.get('TEST_SCALE', '1'))
if scale not in (1, 1.25, 1.5, 2):
    raise ValueError('TEST_SCALE must be 1, 1.25, 1.5 or 2')
mixed = os.environ.get('TEST_LAYOUT', 'single') == 'mixed'
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)


def call(method, parameters=None):
    return bus.call_sync(
        'org.gnome.Mutter.DisplayConfig',
        '/org/gnome/Mutter/DisplayConfig',
        'org.gnome.Mutter.DisplayConfig', method, parameters, None,
        Gio.DBusCallFlags.NONE, 10000, None).unpack()


serial, monitors, logical, properties = call('GetCurrentState')
configuration_properties = (
    {'layout-mode': GLib.Variant('u', 1)}
    if properties.get('supports-changing-layout-mode') else {})
if len(monitors) != (2 if mixed else 1):
    raise RuntimeError('Unexpected virtual monitor count')
configuration = []
expected = []
x = 0
for index, (specification, modes, properties) in enumerate(monitors):
    monitor_scale = 2 if mixed and index == 1 else scale
    mode = next(mode for mode in modes if mode[6].get('is-current'))
    if not any(abs(candidate - monitor_scale) < 0.001 for candidate in mode[5]):
        raise RuntimeError(f'Monitor does not support requested scale {monitor_scale}')
    configuration.append((
        x, 0, monitor_scale, 0, index == 0,
        [(specification[0], mode[0], {})]))
    expected.append(monitor_scale)
    x += round(mode[1] / monitor_scale)

call('ApplyMonitorsConfig', GLib.Variant(
    '(uua(iiduba(ssa{sv}))a{sv})',
    (serial, 1, configuration, configuration_properties)))
time.sleep(0.5)
_, _, logical, _ = call('GetCurrentState')
actual = [monitor[2] for monitor in logical]
if sorted(actual) != sorted(expected):
    raise RuntimeError(f'Mutter applied unexpected scales: {actual}')
print(f'Mutter monitor scales verified: {actual}')
