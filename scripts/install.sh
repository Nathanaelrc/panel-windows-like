#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
uuid=zorin-style-panel@tuusuario.local
language=${LANGUAGE:-${LC_ALL:-${LANG:-en}}}
message() {
    if [[ "$language" == es* ]]; then
        printf '%s\n' "$1"
    else
        printf '%s\n' "$2"
    fi
}
fail() {
    message "$1" "$2" >&2
    exit 1
}

if (( EUID == 0 )); then
    fail 'Ejecuta este script como tu usuario de escritorio, sin sudo.' \
        'Run this script as your desktop user, without sudo.'
fi
if [[ ! -f "$root/metadata.json" || ! -f "$root/scripts/package.sh" ]]; then
    fail 'Descarga o clona el repositorio completo antes de instalar.' \
        'Download or clone the complete repository before installing.'
fi
required=(gnome-shell gnome-extensions glib-compile-schemas msgfmt gjs)
missing=()
for tool in "${required[@]}"; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        missing+=("$tool")
    fi
done
if ((${#missing[@]})); then
    printf 'Missing tools: %s\n' "${missing[*]}" >&2
    [[ -r /etc/os-release ]] || fail 'No se puede identificar la distribución.' \
        'Cannot identify the distribution.'
    . /etc/os-release
    command -v sudo >/dev/null 2>&1 || fail 'Instala sudo y vuelve a ejecutar el script.' \
        'Install sudo and run this script again.'
    case " ${ID:-} ${ID_LIKE:-} " in
        *ubuntu*|*debian*)
            sudo apt-get update
            sudo apt-get install -y gnome-shell gettext libglib2.0-bin gjs
            ;;
        *fedora*)
            sudo dnf install -y gnome-shell gettext glib2 gjs
            ;;
        *)
            fail 'Instala manualmente las herramientas indicadas; se admite Ubuntu, Debian y Fedora.' \
                'Install the listed tools manually; Ubuntu, Debian and Fedora are supported.'
            ;;
    esac
fi
for tool in "${required[@]}"; do
    command -v "$tool" >/dev/null 2>&1 || fail "Falta la herramienta: $tool" \
        "Missing tool: $tool"
done
version=$(gnome-shell --version)
if [[ ! "$version" =~ ([0-9]+)\. ]]; then
    fail "No se reconoce la versión de GNOME: $version" "Unrecognized GNOME version: $version"
fi
major=${BASH_REMATCH[1]}
if ((major < 45 || major > 51)); then
    fail "Se requiere GNOME Shell 45–51; detectado: $version" \
        "GNOME Shell 45–51 is required; detected: $version"
fi
message 'Generando e instalando el paquete…' 'Building and installing the package…'
build_dir=$(mktemp -d "${TMPDIR:-/tmp}/panel-install.XXXXXX")
trap 'rm -r -- "$build_dir"' EXIT
bash "$root/scripts/package.sh" "$build_dir"
archive="$build_dir/$uuid.shell-extension.zip"
[[ -s "$archive" ]] || fail 'No se generó el ZIP de la extensión.' \
    'The extension ZIP was not generated.'
gnome-extensions install --force "$archive"
gjs -c "
const Gio = imports.gi.Gio;
const settings = new Gio.Settings({schema_id: 'org.gnome.shell'});
const enabled = settings.get_strv('enabled-extensions');
if (!enabled.includes('$uuid')) {
    enabled.push('$uuid');
    if (!settings.set_strv('enabled-extensions', enabled))
        throw new Error('Cannot write enabled-extensions');
}
Gio.Settings.sync();
if (settings.get_boolean('disable-user-extensions'))
    printerr('GNOME: disable-user-extensions=true; enable extensions in the Extensions app.');
"
message 'Instalada y marcada para activarse. Cierra sesión y vuelve a entrar.' \
    'Installed and marked for enablement. Log out and back in.'
message 'Si aparece ERROR, consulta los registros; no significa que esté funcionando.' \
    'If the state is ERROR, check the logs; it does not mean the extension is running.'
