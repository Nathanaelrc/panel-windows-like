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

Side panels use the configured panel height as their thickness. Their clock
shows the time and day/month, and status indicators use centered compact icons; open an indicator to
see its full details. Window titles are hidden on side panels. Selecting a
style preset updates its layout settings but keeps the chosen screen edge.
Centered groups stay within the space not occupied by other panel controls.
The task list scrolls when necessary so it cannot push system controls off screen.
System appearance follows the explicit desktop color preference, or the Shell
theme when no preference is set. Custom colors with insufficient text contrast
use black or white text without changing the saved preferences.

## Install

```bash
./scripts/package.sh .
gnome-extensions install --force zorin-style-panel@tuusuario.local.shell-extension.zip
gnome-extensions enable zorin-style-panel@tuusuario.local
```

Log out and back in if Shell does not load the new version immediately.

### Install a GitHub release

Download the extension ZIP from the repository's Releases page, then run:

```bash
gnome-extensions install --force zorin-style-panel@tuusuario.local.shell-extension.zip
gnome-extensions enable zorin-style-panel@tuusuario.local
```

For the current private repository, the downloading account must have access.
With an authenticated GitHub CLI:

```bash
gh release download v0.8.0 --repo Nathanaelrc/panel-windows-like \
    --pattern '*.shell-extension.zip'
```

Only GNOME Shell 45–51 is declared supported; Cinnamon, KDE and other desktop
environments cannot load this extension. Other distributions still require
validation against their Shell build and installed extensions.

## Development

```bash
glib-compile-schemas --strict --dry-run schemas
for po_file in po/*.po; do msgfmt --check -o /dev/null "$po_file"; done
gjs -m tests/quickActions.test.js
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
Tests require `python3-gi` and run on GNOME 46 locally and in GitHub Actions.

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

## License

GPL-3.0-or-later.
