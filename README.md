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

## Install

```bash
./scripts/package.sh .
gnome-extensions install --force zorin-style-panel@tuusuario.local.shell-extension.zip
gnome-extensions enable zorin-style-panel@tuusuario.local
```

Log out and back in if Shell does not load the new version immediately.

## Development

```bash
glib-compile-schemas --strict --dry-run schemas
for po_file in po/*.po; do msgfmt --check -o /dev/null "$po_file"; done
gjs -m tests/quickActions.test.js
./scripts/package.sh dist
```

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

## License

GPL-3.0-or-later.
