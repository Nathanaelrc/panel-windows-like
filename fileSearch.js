import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'close_async');

const ATTRIBUTES = 'standard::name,standard::type,standard::is-hidden,standard::icon';
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'snap', '__pycache__']);

export function normalizeSearchText(text) {
    return (text ?? '').toLocaleLowerCase().normalize('NFD')
        .replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ');
}

/**
 * Breadth-first, non-indexed file name search, so files are found even when
 * the desktop indexer has not crawled them. Bounded by depth and folder count.
 */
export async function scanFiles(query, cancellable, {
    root = Gio.File.new_for_path(GLib.get_home_dir()),
    maxResults = 20,
    maxDepth = 6,
    maxDirectories = 4000,
} = {}) {
    const terms = normalizeSearchText(query).split(' ').filter(Boolean);
    if (terms.length === 0)
        return [];
    const results = [];
    const queue = [[root, 0]];
    let visited = 0;
    while (queue.length > 0 && results.length < maxResults && visited < maxDirectories) {
        const [directory, depth] = queue.shift();
        visited++;
        let enumerator;
        try {
            enumerator = await directory.enumerate_children_async(ATTRIBUTES,
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, cancellable);
        } catch (error) {
            if (error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                throw error;
            continue;
        }
        try {
            for (;;) {
                const infos = await enumerator.next_files_async(100,
                    GLib.PRIORITY_LOW, cancellable);
                if (infos.length === 0)
                    break;
                for (const info of infos) {
                    const name = info.get_name();
                    if (info.get_is_hidden() || name.startsWith('.'))
                        continue;
                    const file = directory.get_child(name);
                    const isDirectory = info.get_file_type() === Gio.FileType.DIRECTORY;
                    const normalized = normalizeSearchText(name);
                    if (terms.every(term => normalized.includes(term)) &&
                        results.length < maxResults)
                        results.push({file, icon: info.get_icon()});
                    if (isDirectory && depth < maxDepth && !SKIPPED_DIRECTORIES.has(name))
                        queue.push([file, depth + 1]);
                }
            }
        } finally {
            enumerator.close_async(GLib.PRIORITY_LOW, null).catch(() => {});
        }
    }
    return results;
}
