#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
test_dir=$(mktemp -d /tmp/panel-installer-test.XXXXXX)
trap 'rm -r -- "$test_dir"' EXIT
mkdir -p "$test_dir/bin" "$test_dir/config" "$test_dir/unrelated"
export XDG_CONFIG_HOME="$test_dir/config" GSETTINGS_BACKEND=keyfile
export INSTALL_TEST_LOG="$test_dir/install.log"
cat >"$test_dir/bin/gnome-shell" <<'EOF'
#!/bin/bash
printf 'GNOME Shell %s\n' "${TEST_SHELL_VERSION:-51.0}"
EOF
cat >"$test_dir/bin/gnome-extensions" <<'EOF'
#!/bin/bash
set -euo pipefail
case "$1" in
    pack)
        for arg in "$@"; do
            if [[ "$arg" == --out-dir=* ]]; then
                out=${arg#--out-dir=}
            fi
        done
        printf 'installer test archive\n' >"$out/zorin-style-panel@tuusuario.local.shell-extension.zip"
        ;;
    install)
        [[ "${INSTALL_TEST_FAIL:-false}" != true ]] || exit 7
        [[ "$2" == --force && -s "$3" ]]
        printf '%s\n' "$3" >>"$INSTALL_TEST_LOG"
        ;;
    *) exit 8 ;;
esac
EOF
chmod +x "$test_dir/bin/gnome-shell" "$test_dir/bin/gnome-extensions"
export PATH="$test_dir/bin:$PATH" LANGUAGE=en
gsettings set org.gnome.shell enabled-extensions "['existing@test.local']"
gsettings set org.gnome.shell disable-user-extensions false
cd "$test_dir/unrelated"
bash "$root/scripts/install.sh" >"$test_dir/output.log"
[[ $(gsettings get org.gnome.shell enabled-extensions) == \
    "['existing@test.local', 'zorin-style-panel@tuusuario.local']" ]]
archive=$(head -1 "$INSTALL_TEST_LOG")
[[ ! -e "$archive" ]]
cd "$root/scripts"
bash install.sh >>"$test_dir/output.log"
[[ $(gsettings get org.gnome.shell enabled-extensions) == \
    "['existing@test.local', 'zorin-style-panel@tuusuario.local']" ]]
if INSTALL_TEST_FAIL=true bash install.sh >"$test_dir/failure.log" 2>&1; then
    echo 'Installer accepted an installation failure' >&2
    exit 1
fi
if TEST_SHELL_VERSION=43.0 bash install.sh >"$test_dir/version.log" 2>&1; then
    echo 'Installer accepted an unsupported Shell version' >&2
    exit 1
fi
grep -q 'GNOME Shell 45' "$test_dir/version.log"
echo 'installer: arbitrary working directory, GNOME 51, preserved settings and explicit failures ok'
