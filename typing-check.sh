#!/usr/bin/env bash
set -uo pipefail
out=$PWD/target/typing
mkdir -p "$out"
if [[ -z "${PROBE_INSIDE:-}" ]]; then
  PROBE_INSIDE=1 timeout -k 10 900 bash "$0" "$@" >"$out/log.txt" 2>&1 </dev/null; status=$?
  cat "$out/log.txt"; echo "probe=$status after ${SECONDS}s"
  exit 0
fi
old=$1 bins=$2
sudo scripts/linux/apt-install.sh xvfb xauth x11-xkb-utils x11-utils xdotool zstd xz-utils dbus dbus-x11 gnome-keyring sway wtype libx11-data mesa-vulkan-drivers libgl1-mesa-dri libegl1 libegl-mesa0 libgtk-3-0t64 libnss3 libgbm1 libasound2t64 libvulkan1 libxcb-xkb1 libxkbcommon-x11-0 libwayland-client0 libwayland-cursor0 libwayland-egl1 >"$out/apt.txt" 2>&1; echo "apt=$?"
sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=0
work=$(mktemp -d)
mkdir -p "$work/old" "$work/new" "$work/bins"
curl -fsSL --max-time 180 "https://github.com/ardia-browser/ardia/releases/download/v$old/Ardia-$old-linux-x64.tar.xz" | tar -xJ -C "$work/old"; echo "old=${PIPESTATUS[*]} at ${SECONDS}s"
tar -I 'zstd -d -T0' -xf "$AGENT_DOWNLOADS/$bins/linux-bins.tar.zst" -C "$work/bins"; echo "bins=$?"
chmod +x "$work/bins/ardia-update-verify"
engine=$(timeout 300 packages/ardiacore/scripts/fetch-engine.sh --arch linux-x86_64 --nearest --deepen); echo "engine=$engine at ${SECONDS}s"
version=$(sed -n 's/^ARDIA_VERSION=//p' version.env)
timeout 300 python3 scripts/linux/package.py --cpu x64 --out "$engine" --app-lib "$work/bins/libardia_app_host.so" --version "$version" --update-verify "$work/bins/ardia-update-verify" --destination "$work/new.tar.xz" --fast --allow-host-glibc >"$out/package.txt" 2>&1; echo "package=$? at ${SECONDS}s"
tar -xJf "$work/new.tar.xz" -C "$work/new" || { echo "STOP: no new package"; tail -20 "$out/package.txt"; exit 1; }
for build in old new; do
  library=$(find "$work/$build" -name libardia_app.so | head -1)
  echo "$build: $(sha256sum "$library" | cut -c1-16) compose worker: $(grep -ac 'compose-table' "$library")"
done
root() { local found; found=$(find "$work/$1" -path '*/lib/ardia' -type d | head -1); echo "${found%/lib/ardia}"; }
for display in x11 wayland; do
  for build in old new; do
    mkdir -p "$work/$display-$build-data"; mkdir -m 700 "$work/$display-$build-runtime"
    XDG_DATA_HOME="$work/$display-$build-data" XDG_RUNTIME_DIR="$work/$display-$build-runtime" timeout -k 5 200 scripts/linux/keyring-session node typing-check.mjs "$display" "$build" "$(root "$build")" 3 2>"$out/$display-$build.err" | tee -a "$out/results.jsonl"
    echo "$display $build done at ${SECONDS}s"
  done
done
python3 -I - "$out/results.jsonl" <<'PY'
import collections, json, sys
rows = collections.defaultdict(dict)
for line in open(sys.argv[1]):
    r = json.loads(line)
    if r["step"] == "focused": continue
    rows[r["display"], r["step"]].setdefault(r["build"], []).append(json.dumps(r["got"], ensure_ascii=False))
for (display, step), got in rows.items():
    print("SAME " if got.get("old") == got.get("new") else "DIFF ", display, "|", step, "| old", got.get("old"), "| new", got.get("new"))
PY
