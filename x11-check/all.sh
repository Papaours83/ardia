#!/usr/bin/env bash
set -uo pipefail
here=x11-check out=target/x11-check work=$(mktemp -d "$RUNNER_TEMP/keys.XXXXXX")
mkdir -p "$out"
verdict=()
say() { verdict+=("$1"); echo "$1 (at $SECONDS s)"; }
finish() {
  if [ -n "${1:-}" ]; then verdict+=("stopped at $1=NOT PROVEN"); fi
  node "$here/verdict.mjs" "$out" "$(printf '%s\n' "${verdict[@]}")"
  exit 0
}
stop() { finish "$1"; }
fetch() {
  mkdir -p "$work/$1" && cd "$work/$1" &&
    curl -fsSL --retry 3 --connect-timeout 10 --max-time 600 -o "$3" "https://github.com/ardia-browser/ardia/releases/download/$2/$3" &&
    curl -fsSL --retry 3 --connect-timeout 10 --max-time 60 -o "$3.sha256" "https://github.com/ardia-browser/ardia/releases/download/$2/$3.sha256" &&
    sha256sum -c "$3.sha256"
}
key=$(engine/engine-key.sh --platform linux)
(fetch app v0.2.53-nightly.5 Ardia-0.2.53-nightly.5-linux-x64.tar.xz) & a=$!
(fetch engine "engine-${key:0:12}" "ArdiaCore-${key:0:12}-linux-x64.tar.xz") & b=$!
scripts/linux/apt-install.sh openbox xfwm4 metacity xdotool xclip x11-utils libxtst6 ibus ibus-hangul sway xwayland grim python3-xlib libxkbcommon-tools || stop "packages"
wait $a || stop "the app package"
wait $b || stop "the engine"
nproc; dpkg-query -W sway 'libwlroots*' xwayland 2>/dev/null
xkbcli compile-keymap --layout us | head -c 40 | grep -q xkb_keymap || stop "the keymap"
sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=0
core=$work/core/ardiacore-linux-x64
python3 -I scripts/linux/runtime_files.py unpack --archive "$work/engine/"*.tar.xz --into "$work/core" --key "$key" >/dev/null || stop "unpacking the engine"

build() {
  local runtime=$work/$1/ardia/lib/ardia lib name
  FAST_CI=1 scripts/linux/build-gpui.sh app-lib --cpu x64 >"$work/$1.out" 2>"$work/$1.err" || { grep -E "^error" -A8 "$work/$1.err" | head -60; return 1; }
  lib=$(tail -1 "$work/$1.out")
  mkdir "$work/$1" && tar -xJf "$work/app/"*.tar.xz -C "$work/$1" || return 1
  cp "$runtime/chrome" "$work/shim"
  python3 -I scripts/linux/runtime_files.py list "$core" | while read -r name; do rm -rf "${runtime:?}/$name"; done
  python3 -I scripts/linux/runtime_files.py copy "$core" "$runtime" && mv -f "$runtime/chrome" "$runtime/ardia" || return 1
  if [ -f "$runtime/chrome_sandbox" ]; then mv -f "$runtime/chrome_sandbox" "$runtime/chrome-sandbox"; fi
  cp "$work/shim" "$runtime/chrome" && chmod 755 "$runtime/chrome" && cp --remove-destination "$lib" "$runtime/libardia_app.so" || return 1
  echo "$1 built at $SECONDS s: $(sha256sum <"$runtime/libardia_app.so" | cut -c1-16)"
}
harness() {
  local name=$1 wanted=$2 rc=0
  GPUI_CHECKS_HERE=1 timeout -k 30 1200 scripts/gpui-checks.sh attached >"$out/$name.log" 2>&1 || rc=$?
  if [ "$wanted" = pass ]; then
    if [ $rc = 0 ] && grep -q "attached_linux: all checks passed" "$out/$name.log"; then say "X server test, $name=PASS"; return; fi
    say "X server test, $name=FAIL exit $rc"
  elif [ $rc != 0 ] && grep -q "$wanted" "$out/$name.log"; then say "X server test, $name=FAILS as it should"
  else say "X server test, $name=NOT PROVEN exit $rc"; fi
  grep -E "^error|panicked|assertion|$wanted|^ *(left|right):" -A3 "$out/$name.log" | tail -20
}
probe() {
  timeout -k 30 3000 node "$here/probe.mjs" "$work/$1/ardia" "$out" "$1" "$2" 1 2>&1 | tee "$out/$1-$2.txt" || true
}

base=$(cat "$here/base")
echo "testing $(cat "$here/head") against $base"
build with || stop "the build with the change"
harness with pass
(cd "$here/before" && find . -type f) | while read -r f; do cp "$here/before/$f" "$f"; done
git diff --stat
build without || stop "the build without the change"
cmp -s "$work/with/ardia/lib/ardia/libardia_app.so" "$work/without/ardia/lib/ardia/libardia_app.so" && stop "both builds are the same"

for wm in openbox none; do for side in with without; do probe $side $wm; done; done & x=$!
for wm in xfwm4 metacity; do for side in without with; do probe $side $wm; done; done & y=$!
(CHECK_SECONDS=3900 timeout -k 30 4200 node "$here/xwayland.mjs" "$work/with/ardia" "$work/without/ardia" "$out" 3 2>&1 | tee "$out/xwayland.txt" | cut -c1-600) & z=$!
wait $x $y $z
echo "checks done at $SECONDS s"
grep "^RATE" "$out/xwayland.txt" | while read -r line; do echo "$line"; done
verdict+=("$(grep "^RATE" "$out/xwayland.txt" | paste -sd";" -)")
finish
