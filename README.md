# Panel Windows Like

A Windows 11–style taskbar and applications menu for **GNOME Shell 45–51**.

## Features

- Taskbar on any screen edge, floating or docked, on every monitor
- Optional Windows 11 centered layout
- Applications menu with categories, search, files and `www:` Google search
- Window previews, badges, overflow button and show-desktop button
- System tray, clock and quick settings with the GNOME accent color
- Automatically hides the GNOME Dock and Desktop Icons while this panel is active
- Auto-hide, dynamic transparency, light/dark/custom themes and fonts
- English and Spanish

## Install

```bash
git clone https://github.com/Nathanaelrc/panel-windows-like.git
cd panel-windows-like
bash scripts/install.sh
```

Log out and back in to load it. Settings are kept when updating
(`git pull` and run the installer again).

Or download the ZIP from [Releases](https://github.com/Nathanaelrc/panel-windows-like/releases/latest):

```bash
gnome-extensions install --force zorin-style-panel@tuusuario.local.shell-extension.zip
gnome-extensions enable zorin-style-panel@tuusuario.local
```

## Search tips

| Type | Result |
| --- | --- |
| `firefox` | Apps and files |
| `www: query` | Google search in your browser |
| `= 2*8` | Calculator |
| `> command` | Run a command |

`=`, `>` and `!` (DuckDuckGo) require **Quick answers and commands** in Preferences.

## Development

```bash
./scripts/package.sh dist          # build the ZIP
bash tests/statusArea.test.sh      # isolated GNOME Shell tests
```

Use `TEST_LAYOUT=mixed` for two monitors and `TEST_LANGUAGE=es` for Spanish.

## License

GPL-3.0-or-later.
