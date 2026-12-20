#!/bin/bash
set -euo pipefail

uuid=zorin-style-panel@tuusuario.local
if [[ "${1:-}" != inner ]]; then
    if [[ -n "${EXPECTED_SHELL_MAJOR:-}" ]]; then
        shell_version=$(gnome-shell --version)
        if [[ "$shell_version" != "GNOME Shell ${EXPECTED_SHELL_MAJOR}."* ]]; then
            printf 'Expected GNOME Shell %s, found %s\n' "$EXPECTED_SHELL_MAJOR" "$shell_version" >&2
            exit 1
        fi
    fi
    root=$(cd "$(dirname "$0")/.." && pwd)
    test_dir=$(mktemp -d /tmp/panel-status-test.XXXXXX)
    trap 'rm -r -- "$test_dir"' EXIT
    mkdir -p "$test_dir/data/gnome-shell/extensions" "$test_dir/config"
    cp -a "$root" "$test_dir/data/gnome-shell/extensions/$uuid"
    glib-compile-schemas --strict "$test_dir/data/gnome-shell/extensions/$uuid/schemas"
    for language in en es; do
        locale_dir="$test_dir/data/gnome-shell/extensions/$uuid/locale/$language/LC_MESSAGES"
        mkdir -p "$locale_dir"
        msgfmt --check -o "$locale_dir/zorin-style-panel.mo" "$root/po/$language.po"
    done
    sed -i '/^    enable() {/a\        global.context.unsafe_mode = true;' \
        "$test_dir/data/gnome-shell/extensions/$uuid/extension.js"
    export XDG_DATA_HOME="$test_dir/data" XDG_CONFIG_HOME="$test_dir/config"
    export GSETTINGS_BACKEND=keyfile TEST_DIR="$test_dir"
    export GIO_USE_VFS=local
    export TEST_LANGUAGE="${TEST_LANGUAGE:-en}"
    export LANGUAGE="$TEST_LANGUAGE" LANG="${TEST_LOCALE:-en_US.UTF-8}" LC_ALL="${TEST_LOCALE:-en_US.UTF-8}"
    dbus-run-session -- bash "$root/tests/statusArea.test.sh" inner
    exit
fi

gsettings set org.gnome.shell enabled-extensions "['$uuid']"
monitors=(--virtual-monitor 1920x1200)
if [[ "${TEST_LAYOUT:-single}" == mixed ]]; then
    monitors+=(--virtual-monitor 1920x1200)
fi
if [[ "${TEST_LAYOUT:-single}" == mixed || "${TEST_SCALE:-1}" != 1 ]] &&
    gsettings list-keys org.gnome.mutter | grep -qx experimental-features; then
    gsettings set org.gnome.mutter experimental-features "['scale-monitor-framebuffer']"
fi
gnome-shell --mode=user --headless --wayland "${monitors[@]}" \
    --no-x11 --wayland-display "panel-status-test-$(basename "$TEST_DIR")" >"$TEST_DIR/shell.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT

eval_shell() {
    local result
    result=$(gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell --method org.gnome.Shell.Eval "$1")
    if [[ "${TEST_PROBE:-false}" == true ]]; then
        echo "$result"
    fi
    if [[ "$result" != "(true,"* ]]; then
        echo "$result" >&2
        tail -40 "$TEST_DIR/shell.log" >&2
        return 1
    fi
}

ready=false
for attempt in {1..60}; do
    if gdbus call --session --dest org.gnome.Shell --object-path /org/gnome/Shell \
        --method org.gnome.Shell.Eval 'global.context.unsafe_mode' 2>/dev/null | grep -q true; then
        ready=true
        break
    fi
    sleep 1
done
if [[ "$ready" != true ]]; then
    tail -40 "$TEST_DIR/shell.log" >&2
    exit 1
fi
sleep 2
/usr/bin/python3 "$TEST_DIR/data/gnome-shell/extensions/$uuid/tests/configureMonitors.py"
sleep 1
if [[ "${TEST_PROBE:-false}" == true ]]; then
    gdbus call --session --dest org.gnome.Mutter.DisplayConfig \
        --object-path /org/gnome/Mutter/DisplayConfig \
        --method org.gnome.Mutter.DisplayConfig.GetCurrentState
fi
eval_shell "global.testExtension=Main.extensionManager.lookup('$uuid').stateObj;
    if(!global.testExtension._panelManager._statusArea._menuWatchId)
        throw Error('status area did not finish enabling');
    global.originalStatus=Object.fromEntries(['dateMenu','quickSettings'].map(key=>
        [key,Main.panel.statusArea[key].get_children().map(actor=>({actor,visible:actor.visible}))]));
    global.testPointer=(imports.gi.Clutter.get_default_backend?.() ??
        global.stage.get_context().get_backend()).get_default_seat()
        .create_virtual_device(imports.gi.Clutter.InputDeviceType.POINTER_DEVICE); true"
eval_shell "global.performanceDone=false;
    import('file://$TEST_DIR/data/gnome-shell/extensions/$uuid/tests/performance.test.js')
        .then(async t=>{await t.run(global.testExtension._panelManager,
            ${TEST_PANEL_FEATURES_ONLY:-false});global.performanceDone=true})
        .catch(error=>{global.performanceFailure=error.message+'; '+error.stack}); true"
for attempt in {1..40}; do
    result=$(gdbus call --session --dest org.gnome.Shell \
        --object-path /org/gnome/Shell --method org.gnome.Shell.Eval \
        'Boolean(global.performanceDone || global.performanceFailure)')
    if [[ "$result" == "(true, 'true')" ]]; then
        break
    fi
    sleep 0.3
done
eval_shell "(()=>{if(!global.performanceDone)
    throw Error(global.performanceFailure||'performance tests did not complete');return true})()"
if [[ "${TEST_PANEL_FEATURES_ONLY:-false}" == true ]]; then
    if grep -A8 -E 'JS ERROR|Zorin Style Panel: .*failed|No signal|invalid signal handler' "$TEST_DIR/shell.log"; then
        echo "Unexpected extension errors in isolated Shell log" >&2
        exit 1
    fi
    echo "panel: theme, floating geometry, monitor menu and alignment ok"
    exit 0
fi
echo "performance: task reuse, menu cache, monitor filtering and late indicators ok"
echo "power: localized icons, live availability, clicks, themes and cancellation ok ($TEST_LANGUAGE)"
if [[ "${TEST_LAYOUT:-single}" == mixed ]]; then
    eval_shell "global.testExtension._settings.set_boolean('show-secondary-monitors',true);true"
fi

for cycle in {1..3}; do
    for edge in left bottom right top; do
        eval_shell "global.testExtension._settings.set_string('panel-position','$edge'); true"
        sleep 0.6
        eval_shell "(()=>{for(let key of ['dateMenu','quickSettings']) {
            let button=Main.panel.statusArea[key];
            if(!button.mapped) throw Error(key+' button not mapped');
            if(['top','bottom'].includes('$edge')) {
                for(let {actor,visible} of global.originalStatus[key]) {
                    if(actor.get_parent()!==button||actor.visible!==visible||
                        visible&&(!actor.mapped||actor.get_transformed_size().some(size=>!Number.isFinite(size)||size<=0)))
                        throw Error(key+' lost content after $edge, cycle $cycle');
                }
            }
        } return true})()"
        eval_shell "(()=>{let p=global.testExtension._panelManager,
            m=Main.layoutManager.primaryMonitor,
            s=imports.gi.St.ThemeContext.get_for_stage(global.stage).scale_factor,
            vertical=['left','right'].includes('$edge'),r=Main.layoutManager.getWorkAreaForMonitor(m.index),
            thickness=p._settings.get_int('panel-height')*s;
            if((vertical?p._panel.width:p._panel.height)!==thickness)
                throw Error('unexpected scaled panel thickness');
            if((vertical?m.width-r.width:m.height-r.height)!==thickness)
                throw Error('unexpected scaled strut');
            for(let {panel,monitor} of p._secondaryPanels){
                let area=Main.layoutManager.getWorkAreaForMonitor(monitor.index);
                if((vertical?panel.width:panel.height)!==thickness||
                    (vertical?monitor.width-area.width:monitor.height-area.height)!==thickness)
                    throw Error('unexpected secondary monitor geometry');
                for(let a of panel.get_children()){
                    let [x,y]=a.get_transformed_position(),[w,h]=a.get_transformed_size();
                    if(x<panel.x||x+w>panel.x+panel.width||y<panel.y||y+h>panel.y+panel.height)
                        throw Error('secondary task outside panel');
                }
            }
            for(let key of ['dateMenu','quickSettings']){
                let a=Main.panel.statusArea[key],[x,y]=a.get_transformed_position(),
                    [w,h]=a.get_transformed_size();
                if(![x,y,w,h].every(Number.isFinite)||x<p._panel.x||
                    x+w>p._panel.x+p._panel.width||y<p._panel.y||
                    y+h>p._panel.y+p._panel.height)throw Error(key+' outside panel');
            }return true})()"
        for key in dateMenu quickSettings; do
            eval_shell "(()=>{let a=Main.panel.statusArea['$key'],
                [x,y]=a.get_transformed_position(),[w,h]=a.get_transformed_size(),C=imports.gi.Clutter;
                global.testPointer.notify_absolute_motion(0,x+w/2,y+h/2);
                global.testPointer.notify_button(0,1,C.ButtonState.PRESSED);
                global.testPointer.notify_button(0,1,C.ButtonState.RELEASED);return true})()"
            sleep 0.3
            eval_shell "(()=>{let m=Main.panel.statusArea['$key'].menu;
                if(!m.isOpen) throw Error('$key click failed after $edge');m.close(0);return true})()"
        done
    done
done
eval_shell "global.testExtension._settings.set_string('panel-position','left'); true"
sleep 0.6
eval_shell "global.testExtension.disable(); true"
sleep 0.3
eval_shell "(()=>{if(!Main.panel.visible)throw Error('stock panel not restored');
    for(let [key,children] of Object.entries(global.originalStatus))
        for(let {actor,visible} of children)
            if(actor.get_parent()!==Main.panel.statusArea[key]||actor.visible!==visible)
                throw Error(key+' content not restored on disable');
    return true})()"
echo "statusArea: repeated orientation changes and clicks ok"
if grep -E 'JS ERROR|Zorin Style Panel: .*failed|No signal|invalid signal handler' "$TEST_DIR/shell.log"; then
    echo "Unexpected extension errors in isolated Shell log" >&2
    exit 1
fi
