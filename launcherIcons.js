import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DISTRIBUTION_ICONS = {
    'distributor-logo-debian': ['debian-logo.png', 'debian-logo'],
    'distributor-logo-ubuntu': ['ubuntu-logo.svg', 'ubuntu-logo'],
    'hadassaos-logo': ['hadassaos-logo.png', 'hadassaos-logo'],
};

export function getLauncherIcon(name, symbolic = false) {
    const base = name.trim().replace(/-symbolic$/, '') || 'view-app-grid';
    const distribution = Object.hasOwn(DISTRIBUTION_ICONS, base)
        ? DISTRIBUTION_ICONS[base] : null;
    if (distribution && !symbolic) {
        for (const dir of GLib.get_system_data_dirs()) {
            const file = Gio.File.new_for_path(GLib.build_filenamev([dir, 'pixmaps', distribution[0]]));
            if (file.query_exists(null))
                return new Gio.FileIcon({file});
        }
    }

    const names = [base, ...(distribution ? [distribution[1]] : [])];
    return Gio.ThemedIcon.new_from_names(symbolic
        ? [...names.map(icon => `${icon}-symbolic`), 'view-app-grid-symbolic']
        : [...names, ...names.map(icon => `${icon}-symbolic`), 'view-app-grid-symbolic']);
}
