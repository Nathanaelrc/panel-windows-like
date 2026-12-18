# Contributing

1. Keep GNOME 45–51 compatibility: no legacy CommonJS imports.
2. Put changing Shell internals behind a helper in `compat.js`.
3. Every signal, timeout, actor and keybinding must be released in `disable()`.
4. Use logical pixels and snap only final allocation values.
5. Add translations for new user-visible strings.
6. Test light and dark themes, Wayland, X11, multiple monitors and fractional
   scale when the environment supports them.
7. Run all commands in the README before opening a pull request.

Bug reports should include the GNOME Shell version, session type, monitor
scale, theme, relevant `journalctl` lines, and reproduction steps.
