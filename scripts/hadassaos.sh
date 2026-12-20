#!/bin/bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y \
    ubuntu-desktop-minimal \
    gdm3 \
    ubuntu-drivers-common \
    curl git ca-certificates flatpak

UUID='zorin-style-panel@tuusuario.local'
EXTENSION_DIR="/etc/skel/.local/share/gnome-shell/extensions/$UUID"
WORK_DIR="$(mktemp -d)"

git clone --depth 1 https://github.com/Nathanaelrc/panel-windows-like.git "$WORK_DIR"
rm -rf "$EXTENSION_DIR"
mkdir -p "$EXTENSION_DIR"
cp -a "$WORK_DIR"/. "$EXTENSION_DIR/"

mkdir -p \
    /usr/share/backgrounds/hadassaos \
    /usr/share/pixmaps \
    /etc/skel/Pictures/Wallpapers
install -Dm644 "$WORK_DIR/assets/hadassaos-logo.png" \
    /usr/share/pixmaps/hadassaos-logo.png
install -Dm644 "$WORK_DIR/assets/wallpapers/"*.png \
    /usr/share/backgrounds/hadassaos/
cp -a "$WORK_DIR/assets/wallpapers/." \
    /etc/skel/Pictures/Wallpapers/
rm -rf "$WORK_DIR"

glib-compile-schemas "$EXTENSION_DIR/schemas"

mkdir -p /etc/dconf/profile /etc/dconf/db/local.d

cat >/etc/dconf/profile/user <<'EOF'
user-db:user
system-db:local
EOF

cat >/etc/dconf/db/local.d/00-hadassaos-desktop <<'EOF'
[org/gnome/desktop/interface]
color-scheme='default'
show-battery-percentage=true

[org/gnome/desktop/session]
idle-delay=uint32 300

[org/gnome/desktop/peripherals/touchpad]
tap-to-click=true

[org/gnome/desktop/background]
picture-uri='file:///usr/share/backgrounds/hadassaos/hadassaos-desierto.png'
picture-uri-dark='file:///usr/share/backgrounds/hadassaos/hadassaos-desierto.png'
picture-options='zoom'

[org/gnome/shell]
enabled-extensions=['zorin-style-panel@tuusuario.local']
EOF

cat >/etc/dconf/db/local.d/10-panel-windows-like <<'EOF'
[org/gnome/shell/extensions/zorin-style-panel]
panel-position='bottom'
panel-height=48
panel-floating=false
panel-autohide=false
dynamic-transparency=true
use-system-accent=true
hide-dock-with-panel=true
show-secondary-monitors=true
show-desktop-button=true
center-taskbar=false
center-launcher=false
EOF

dconf update

systemctl enable gdm3
systemctl set-default graphical.target

echo 'HadassaOS desktop and Panel Windows Like are ready.'
