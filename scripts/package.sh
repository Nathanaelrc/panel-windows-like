#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."
out="${1:-dist}"
mkdir -p "$out"

sources=(
    --extra-source=appearance.js
    --extra-source=applicationsMenu.js
    --extra-source=compat.js
    --extra-source=fileSearch.js
    --extra-source=launcherIcons.js
    --extra-source=panel.js
    --extra-source=panelExtras.js
    --extra-source=pixelGrid.js
    --extra-source=quickActions.js
    --extra-source=statusArea.js
    --extra-source=statusTones.js
    --extra-source=stylePresets.js
    --extra-source=taskbar.js
    --extra-source=windowPreview.js
)

exec gnome-extensions pack \
    --force \
    --out-dir="$out" \
    --podir=po \
    --schema=schemas/org.gnome.shell.extensions.zorin-style-panel.gschema.xml \
    "${sources[@]}" .
