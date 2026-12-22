# Changelog

## 0.9.2

- Always show a 16px Bluetooth status icon on horizontal panels, even when GNOME hides it from Quick Settings.
- Use the same BlueZ adapter and device-state logic in horizontal and vertical panels.
- Hide the horizontal duplicate in side panels so each icon is shown exactly once.

## 0.9.1

- Replace the oversized HadassaOS menu logo with a clean, recognizable hexagonal monogram and install it in SVG/PNG form.
- Keep horizontal and vertical launcher icons inside the available panel height instead of allowing a configured size to overflow.

## 0.9.0

- Keep task, launcher and status icons and panel/menu text on whole physical pixels at fractional scales (125%, 150%, 175%), fixing blurry favourites and jagged small fonts.
- Colour Bluetooth, network, battery and volume icons by device state in every panel position.
- Default the applications menu icon to the running distribution's logo (`auto`, from os-release).
- Offer 25+ distribution logos taken from distribution packages or installed icon themes, so they no longer change or disappear when switching icon themes.
- Add a system icon chooser to use any icon from the current theme as the menu icon.
- Show live Quick Settings icons in side panels and hide the Activities overview dash while the panel is enabled.

## 0.8.2

- Add localized launcher and application context menus for panel editing and pinned icons.
- Compact menu rows and header, with accent highlights in light and dark themes.
- Fix application and power-button clicks in the applications menu.
- Compact the power controls and apply the configured accent to the menu.
- Align menu and task icons, and add applications menus to secondary panels.
- Dock floating panels per monitor when a window is maximized.
- Move the workspace indicator beside system controls and follow desktop appearance changes.
- Fix enabling on GNOME Shell 50+ by omitting the removed `affectsInputRegion` chrome parameter.
- Add a working-directory-independent installer for Ubuntu, Debian and Fedora.
- Support newer box orientation and scroll-view child APIs through compatibility helpers.
- Make partial startup cleanup safe and preserve the original startup error.
- Recalculate centering after viewport layout changes instead of using stale allocations.

## 0.8.1
- Replace the power submenu with direct icon controls and localized labels.
- Update power action availability live and cancel queued actions on menu teardown.
- Center the macOS launcher and applications as a single group instead of separating them.
- Test floating macOS controls and horizontal centering across repeated edge changes.

## 0.8.0

- Reuse unchanged task buttons and update focus indicators without rebuilding them.
- Cache application catalogs and categories, invalidating on installation and favorites changes.
- Track status indicators through signals with a slower fallback for third-party extensions.
- Apply the same window and monitor filters to task buttons and live previews.
- Add regression tests for task reuse, cache invalidation and dynamically added indicators.
- Add real Mutter scale tests at 100%, 125%, 200% and mixed 150%/200% virtual monitors.
- Extend GitHub Actions with isolated Wayland integration tests on GNOME 46.

## 0.7.2

- Preserve the original status actors' visibility during vertical compact mode.
- Restore status content after repeated orientation changes without shrinking hit areas.
- Add a headless regression test checking content restoration and actual pointer clicks.

## 0.7.1

- Use the configured panel thickness for side panels and compact their status indicators.
- Center the Windows 11 task group against the screen when space permits.
- Reset layout-related options consistently when applying a style preset.
- Keep system controls visible when the task list overflows, with scrollable tasks.
- Align side-panel icons and display both time and date with larger status hit areas.
- Follow Shell themes and improve menu contrast, descriptions and scrollbars.

## 0.7.0

- Rename the extension to Panel Windows Like without changing existing settings.
- Place window indicators below the application icon, with a bar for the active window.
- Center the applications menu button with taskbar icons in the Windows 11 preset.
- Allow the panel to be placed at any screen edge, including vertical side panels.

## 0.6.1

- Keep status menus aligned while fading out instead of jumping upwards.
- Improve search result alignment, spacing, and long application names.
- Ignore search provider results that arrive after the menu is destroyed.

## 0.6.0

- Add window previews, drag reordering, badges, progress and scroll cycling.
- Add contextual close-all and move actions.
- Add secondary monitor taskbars and per-monitor filtering.
- Add floating, auto-hide and dynamic transparency styles.
- Add show desktop and workspace controls.
- Add coordinated presets and portable settings profiles.
- Add frequent applications, quick answers and configurable menu shortcut.
- Add system accent support, GitHub workflow and project documentation.

## 0.5.3

- Improve popup geometry and theme integration.
- Improve global search sizing and activation behavior.
- Add complete Spanish localization.
