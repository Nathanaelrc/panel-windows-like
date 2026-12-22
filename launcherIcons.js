import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const AUTO_ICON = 'auto';

// [os-release ID, label, icon names]. Names come from the distribution's own
// packages (pixmaps/hicolor) first, then the common `distributor-logo-*`
// names shipped by icon themes such as Papirus.
export const DISTRIBUTIONS = [
    ['hadassaos', 'HadassaOS', ['hadassaos-logo']],
    ['ubuntu', 'Ubuntu', ['ubuntu-logo', 'distributor-logo-ubuntu']],
    ['debian', 'Debian', ['debian-logo', 'distributor-logo-debian']],
    ['fedora', 'Fedora', ['fedora-logo-icon', 'distributor-logo-fedora']],
    ['zorin', 'Zorin OS', ['zorin-logo', 'distributor-logo-zorin']],
    ['linuxmint', 'Linux Mint', ['linuxmint-logo', 'distributor-logo-linux-mint']],
    ['pop', 'Pop!_OS', ['pop-os-logo', 'distributor-logo-pop-os']],
    ['elementary', 'elementary OS', ['elementary-logo', 'distributor-logo-elementary']],
    ['arch', 'Arch Linux', ['archlinux-logo', 'distributor-logo-archlinux']],
    ['manjaro', 'Manjaro', ['manjaro-logo', 'distributor-logo-manjaro']],
    ['endeavouros', 'EndeavourOS', ['endeavouros', 'distributor-logo-endeavouros']],
    ['opensuse', 'openSUSE', ['opensuse-logo', 'distributor-logo-opensuse']],
    ['kali', 'Kali Linux', ['kali-logo', 'distributor-logo-kali-linux']],
    ['nixos', 'NixOS', ['nix-snowflake', 'distributor-logo-nixos']],
    ['vanilla', 'Vanilla OS', ['vanilla-os-logo', 'distributor-logo-vanilla-os']],
    ['rhel', 'Red Hat', ['rhel-logo', 'distributor-logo-rhel']],
    ['deepin', 'deepin', ['deepin-logo', 'distributor-logo-deepin']],
    ['solus', 'Solus', ['solus-logo', 'distributor-logo-solus']],
    ['mx', 'MX Linux', ['mx-logo', 'distributor-logo-mx']],
    ['void', 'Void Linux', ['void-logo', 'distributor-logo-void']],
    ['kubuntu', 'Kubuntu', ['kubuntu-logo', 'distributor-logo-kubuntu']],
    ['xubuntu', 'Xubuntu', ['xubuntu-logo', 'distributor-logo-xubuntu']],
    ['lubuntu', 'Lubuntu', ['lubuntu-logo', 'distributor-logo-lubuntu']],
    ['ubuntu-mate', 'Ubuntu MATE', ['ubuntu-mate-logo', 'distributor-logo-ubuntu-mate']],
    ['ubuntu-budgie', 'Ubuntu Budgie', ['ubuntu-budgie-logo', 'distributor-logo-ubuntu-budgie']],
    ['raspbian', 'Raspberry Pi OS', ['raspberry-pi-logo', 'distributor-logo-raspbian']],
];

const SIZE_DIRS = ['scalable', '256x256', '128x128', '96x96', '64x64', '48x48', '48x48@2x', '32x32'];
const CONTEXTS = ['apps', 'places'];
const EXTENSIONS = ['svg', 'png'];
const fileCache = new Map();
let themeDirs = null;

function exists(path) {
    return GLib.file_test(path, GLib.FileTest.IS_REGULAR);
}

function dataDirs() {
    return [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()];
}

// Every installed icon theme in a fixed order (hicolor first), independent of
// the active theme, so a distribution logo stays the same after a theme change.
function getThemeDirs() {
    if (themeDirs)
        return themeDirs;
    const roots = [
        GLib.build_filenamev([GLib.get_home_dir(), '.icons']),
        ...dataDirs().map(dir => GLib.build_filenamev([dir, 'icons'])),
    ];
    const hicolor = [];
    const others = [];
    for (const root of roots) {
        let names = [];
        try {
            const dir = GLib.Dir.open(root, 0);
            let name;
            while ((name = dir.read_name()) !== null)
                names.push(name);
            dir.close();
        } catch {
            continue;
        }
        names = names.filter(name =>
            exists(GLib.build_filenamev([root, name, 'index.theme']))).sort();
        for (const name of names)
            (name === 'hicolor' ? hicolor : others).push(GLib.build_filenamev([root, name]));
    }
    themeDirs = [...hicolor, ...others];
    return themeDirs;
}

function findIconFile(name) {
    if (fileCache.has(name))
        return fileCache.get(name);
    let found = null;
    if (name.startsWith('/')) {
        found = exists(name) ? name : null;
    } else {
        search: {
            for (const dir of dataDirs()) {
                for (const ext of EXTENSIONS) {
                    const path = GLib.build_filenamev([dir, 'pixmaps', `${name}.${ext}`]);
                    if (exists(path)) {
                        found = path;
                        break search;
                    }
                }
            }
            for (const theme of getThemeDirs()) {
                for (const size of SIZE_DIRS) {
                    for (const context of CONTEXTS) {
                        for (const ext of EXTENSIONS) {
                            const path = GLib.build_filenamev(
                                [theme, size, context, `${name}.${ext}`]);
                            if (exists(path)) {
                                found = path;
                                break search;
                            }
                        }
                    }
                }
            }
        }
    }
    fileCache.set(name, found);
    return found;
}

export function findDistribution(value) {
    const name = value.trim().replace(/-symbolic$/, '');
    return DISTRIBUTIONS.find(([id, , names]) =>
        name === `distro:${id}` || names.includes(name)) ?? null;
}

function osInfo(key) {
    try {
        return GLib.get_os_info(key) ?? '';
    } catch {
        return '';
    }
}

// Icon names for the running distribution, from os-release LOGO and ID.
export function getSystemDistributionNames() {
    const names = [];
    const logo = osInfo('LOGO');
    if (logo)
        names.push(logo);
    const ids = [osInfo('ID'), ...osInfo('ID_LIKE').split(/\s+/)].filter(Boolean);
    for (const id of ids) {
        const match = DISTRIBUTIONS.find(([key]) => id === key || id.startsWith(`${key}-`));
        if (match)
            names.push(...match[2]);
        names.push(`distributor-logo-${id}`);
    }
    names.push('distributor-logo');
    return [...new Set(names)];
}

function namesFor(value) {
    const base = value.trim().replace(/-symbolic$/, '') || AUTO_ICON;
    if (base === AUTO_ICON)
        return {names: getSystemDistributionNames(), pinned: true};
    const distribution = findDistribution(base);
    if (distribution)
        return {names: [...new Set([...distribution[2], base])].filter(n => !n.startsWith('distro:')), pinned: true};
    return {names: [base], pinned: base.startsWith('/')};
}

// Distribution logos resolve to the file their distribution (or any installed
// theme) ships, so they survive icon theme changes; any other name follows the
// active icon theme like a normal system icon.
export function getLauncherIcon(value, symbolic = false) {
    const {names, pinned} = namesFor(value);
    if (!symbolic && pinned) {
        for (const name of names) {
            const path = findIconFile(name);
            if (path)
                return new Gio.FileIcon({file: Gio.File.new_for_path(path)});
        }
    }
    const themed = names.filter(name => !name.startsWith('/'));
    return Gio.ThemedIcon.new_from_names(symbolic
        ? [...themed.map(icon => `${icon}-symbolic`), 'start-here-symbolic', 'view-app-grid-symbolic']
        : [...themed, ...themed.map(icon => `${icon}-symbolic`), 'start-here', 'view-app-grid-symbolic']);
}

// First icon name the value resolves to, e.g. 'hadassaos-logo' for 'auto' on HadassaOS.
export function primaryIconName(value) {
    const {names} = namesFor(value);
    return names.find(name => findIconFile(name)) ?? names[0];
}

export function isDistributionAvailable(value) {
    return namesFor(value).names.some(name => findIconFile(name) !== null);
}
