#!/bin/bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive

# Remove the local CD-ROM source left by the Cubic build.
for source in /etc/apt/sources.list /etc/apt/sources.list.d/*; do
    [ -f "$source" ] || continue
    if grep -qE '(^|[[:space:]])(deb )?file:/cdrom|cdrom:' "$source"; then
        mv "$source" "$source.cubic-cdrom-disabled"
    fi
done

apt-get update
apt-get install -y \
    software-properties-common \
    ubuntu-desktop-minimal \
    gdm3 \
    ubuntu-drivers-common \
    curl git ca-certificates \
    flatpak gnome-software gnome-software-plugin-flatpak

add-apt-repository -y universe

# Brave is the default browser; its repository supplies future APT updates.
install -d -m0755 /usr/share/keyrings
curl -fsSLo /usr/share/keyrings/brave-browser-archive-keyring.gpg \
    https://brave-browser-apt-release.s3.brave.com/brave-browser-archive-keyring.gpg
curl -fsSLo /etc/apt/sources.list.d/brave-browser-release.sources \
    https://brave-browser-apt-release.s3.brave.com/brave-browser.sources
apt-get update
apt-get install -y brave-browser

# Install the current Papirus icon theme and set it as the system default.
add-apt-repository -y ppa:papirus/papirus || true
apt-get update
apt-get install -y papirus-icon-theme

# Keep Snap available as an optional choice, but do not preinstall snapd.
apt-get purge -y snapd gnome-software-plugin-snap || true
systemctl disable --now snapd.service snapd.socket snapd.seeded.service 2>/dev/null || true
rm -rf /snap /var/snap /var/lib/snapd

# Register Flathub for applications installed through GNOME Software.
flatpak remote-add --if-not-exists flathub \
    https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak remote-modify --enable flathub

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

mkdir -p /etc/skel/.config
cat >/etc/skel/.config/mimeapps.list <<'EOF'
[Default Applications]
x-scheme-handler/http=brave-browser.desktop
x-scheme-handler/https=brave-browser.desktop
x-scheme-handler/about=brave-browser.desktop
x-scheme-handler/unknown=brave-browser.desktop
text/html=brave-browser.desktop
application/xhtml+xml=brave-browser.desktop

[Added Associations]
x-scheme-handler/http=brave-browser.desktop
x-scheme-handler/https=brave-browser.desktop
text/html=brave-browser.desktop
application/xhtml+xml=brave-browser.desktop
EOF

update-alternatives --install /usr/bin/x-www-browser x-www-browser \
    /usr/bin/brave-browser 100
update-alternatives --set x-www-browser /usr/bin/brave-browser

cat >/etc/dconf/db/local.d/00-hadassaos-desktop <<'EOF'
[org/gnome/desktop/interface]
color-scheme='default'
show-battery-percentage=true
icon-theme='Papirus'

[org/gnome/desktop/session]
idle-delay=uint32 300

[org/gnome/desktop/peripherals/touchpad]
tap-to-click=true

[org/gnome/desktop/background]
picture-uri='file:///usr/share/backgrounds/hadassaos/hadassaos-lago.png'
picture-uri-dark='file:///usr/share/backgrounds/hadassaos/hadassaos-lago.png'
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

mkdir -p /etc/skel/.local/share/flatpak
systemctl enable gdm3
systemctl set-default graphical.target

echo 'HadassaOS desktop and Panel Windows Like are ready.'
