# Panel Windows Like

A modern bottom taskbar and applications menu for GNOME Shell 45–51.

The existing extension UUID and settings schema retain their original names
for compatibility with existing installations and preferences.

## Features

- Primary monitor panel with a real strut and optional floating style
- Select the bottom, top, left, or right screen edge in Preferences
- Optional Windows 11-style centered menu button and taskbar
- Compact taskbar on secondary monitors
- Live window thumbnails, badges, progress, grouped or individual windows
- Drag and drop favorites, context actions, window scrolling, move to monitor/workspace
- Show desktop and workspace indicator
- Smart auto-hide and dynamic transparency
- GNOME-aware light, dark, custom and system accent colors
- Cinnamon-inspired applications menu with categories, frequent apps and GNOME search
- `=` calculations/conversions, `>` commands and `!` web search
- Papirus and other system icon themes, distribution logo presets
- Spanish and English localization
- Extensively editable from Preferences, including presets and JSON profiles
- Incremental task updates and cached application catalogs
- Direct power controls with icons, Spanish/English labels and live availability

Side panels use the configured panel height as their thickness. Their clock
shows the time and day/month, and status indicators use centered compact icons; open an indicator to
see its full details. Window titles are hidden on side panels. Selecting a
style preset updates its layout settings but keeps the chosen screen edge.
The macOS preset centers the launcher and applications together on horizontal
panels, while keeping the clock and system controls accessible at the end.
Centered groups stay within the space not occupied by other panel controls.
The task list scrolls when necessary so it cannot push system controls off screen.
System appearance follows the explicit desktop color preference, or the Shell
theme when no preference is set. Custom colors with insufficient text contrast
use black or white text without changing the saved preferences.
The applications menu shows Suspend, Restart, Power Off and Log Out directly
in its footer. Unavailable actions stay visible but disabled. Restart, shutdown
and logout retain GNOME's confirmation dialogs; closing the menu or disabling
the extension cancels any action that has not yet been dispatched.

## Install

From a source checkout on Ubuntu, Debian or Fedora:

```bash
git clone https://github.com/Nathanaelrc/panel-windows-like.git
cd panel-windows-like
bash scripts/install.sh
```

For an existing checkout, run `git pull --ff-only` first. The installer can also
be run as `bash install.sh` from `scripts/`: it resolves the source directory
itself, installs missing build dependencies with `sudo`, builds the ZIP and
installs it for your desktop user. Do not run the entire script with `sudo`.
It preserves existing enabled extensions and settings. Log out and back in
after installation; a selected extension with state `ERROR` is not running.
GNOME Shell 45–51 is required, independently of the distribution version.

To build and install manually:

```bash
./scripts/package.sh .
gnome-extensions install --force zorin-style-panel@tuusuario.local.shell-extension.zip
gnome-extensions enable zorin-style-panel@tuusuario.local
```

Log out and back in if Shell does not load the new version immediately.

### Install a GitHub release

Download the extension ZIP and `SHA256SUMS` from the
[public Releases page](https://github.com/Nathanaelrc/panel-windows-like/releases/latest),
then run from the download directory:

```bash
sha256sum -c SHA256SUMS
gnome-extensions install --force zorin-style-panel@tuusuario.local.shell-extension.zip
gnome-extensions enable zorin-style-panel@tuusuario.local
```

The repository and release downloads are public; no GitHub account is required.
Download version 0.8.2 directly:

```bash
curl -fLO https://github.com/Nathanaelrc/panel-windows-like/releases/download/v0.8.2/zorin-style-panel@tuusuario.local.shell-extension.zip
curl -fLO https://github.com/Nathanaelrc/panel-windows-like/releases/download/v0.8.2/SHA256SUMS
```

Only GNOME Shell 45–51 is declared supported; Cinnamon, KDE and other desktop
environments cannot load this extension. Other distributions still require
validation against their Shell build and installed extensions.

## Development

```bash
glib-compile-schemas --strict --dry-run schemas
for po_file in po/*.po; do msgfmt --check -o /dev/null "$po_file"; done
gjs -m tests/quickActions.test.js
bash tests/install.test.sh
bash tests/statusArea.test.sh
TEST_SCALE=1.25 bash tests/statusArea.test.sh
TEST_SCALE=2 bash tests/statusArea.test.sh
TEST_SCALE=1.5 TEST_LAYOUT=mixed bash tests/statusArea.test.sh
./scripts/package.sh dist
```

The status-area regression test uses an isolated headless Wayland session and
temporary settings. It requires a GNOME Shell build supporting `--headless`
and `--virtual-monitor`; it does not restart or reconfigure the current session.
It checks original actor restoration, pointer clicks, task reuse, application
cache invalidation, late indicators, window filters, panel bounds and struts.
The fractional/mixed variants apply temporary monitor layouts to that isolated
session and verify the actual scales reported by Mutter.
Tests require `python3-gi`, `gettext` and an `en_US.UTF-8` locale, and run on
GNOME 46 locally and in GitHub Actions. `TEST_LANGUAGE=es` or `en` verifies
the actual power labels, dynamic availability, pointer clicks, light/dark
themes at the smallest menu size, and cancellation of queued actions.

Nested Wayland test:

```bash
dbus-run-session -- gnome-shell --nested --wayland
```

On GNOME 49+ use `--devkit` or `--headless` as appropriate when `--nested` is no
longer offered by the installed Shell build.

## Compatibility notes

The extension isolates Shell-internal behavior in `compat.js`. GNOME's search
provider containers, message tray sources, and LauncherEntry protocol are
defensive optional integrations: a Shell API change must not prevent the panel
from loading. These internal contracts should be checked against Looking Glass
and the target Shell source for releases outside the currently tested GNOME 46.
The Clutter child-change signal names are selected by introspection in
`compat.js`. Fractional-scale geometry tests use virtual monitors; visual
crispness on physical monitors and Shell 45, 47–51 still need separate testing.
Power controls use Shell's `SystemActions` capability notifications and
`activateSuspend`, `activateRestart`, `activatePowerOff`, and `activateLogout`.
Verify those internal contracts against the target Shell source on upgrades;
the integration tests never execute real power or logout actions.
Box layout orientation and scroll-view child attachment use capability helpers
for older Shell releases and the newer `orientation`/`set_child` APIs.
Startup cleanup preserves the original error if teardown also fails.

## License

GPL-3.0-or-later.
