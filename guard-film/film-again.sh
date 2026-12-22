#!/usr/bin/env bash
set -uo pipefail
bad=0
here=$(cd "$(dirname "$0")" && pwd); repo=$PWD
out="$repo/target/guard-film"; mkdir -p "$out"; wout=$(cygpath -w "$out")
work=$(cygpath -u "${RUNNER_TEMP:?}")/guard-film; mkdir -p "$work"
tag=v0.2.53-nightly.5; name=Ardia-0.2.53-nightly.5-windows-x64-setup.exe
base=https://github.com/ardia-browser/ardia/releases/download/$tag
exec > >(tee "$out/run.log") 2>&1
df -h "$repo" "$work" | cat
command -v ffmpeg >/dev/null || choco install -y ffmpeg --no-progress --limit-output | tail -2
export PATH="$PATH:/c/ProgramData/chocolatey/bin"; ffmpeg -version | head -1
curl -fsSL --retry 3 -o "$work/$name" "$base/$name" && curl -fsSL --retry 3 -o "$work/$name.sha256" "$base/$name.sha256" || { echo "FATAL download"; exit 1; }
want=$(grep -oE '[0-9a-fA-F]{64}' "$work/$name.sha256" | head -1 | tr A-F a-f); got=$(sha256sum "$work/$name" | cut -d' ' -f1)
[ -n "$want" ] && [ "$want" = "$got" ] || { echo "FATAL checksum"; exit 1; }
SETUP=$(cygpath -w "$work/$name") DIR=$(cygpath -w "$work/before") powershell.exe -NoProfile -Command '$p = Start-Process -FilePath $env:SETUP -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART","/DIR=`"$env:DIR`"" -Wait -PassThru; "setup exit $($p.ExitCode)"'
[ -f "$work/before/ArdiaApp.dll" ] || { echo "FATAL no app after setup"; exit 1; }
powershell.exe -NoProfile -Command 'Set-DisplayResolution -Width 1440 -Height 900 -Force; Start-Sleep 2; Add-Type -AssemblyName System.Windows.Forms; "desktop " + [System.Windows.Forms.SystemInformation]::VirtualScreen'
before=$(cygpath -w "$work/before"); after=$(cygpath -w "$work/after")
timeout 300 node "$here/measure.mjs" size "$before" "$wout" || { echo "FATAL measure"; exit 1; }
timeout 300 node "$here/film.mjs" before "$before" "$wout"; rc=$?; echo "film before exit $rc"; [ $rc = 0 ] || bad=1
[ -s "$out/before-raw.mp4" ] || { echo "FATAL no recording"; exit 1; }
if [ "$1" = build ]; then
  SECONDS=0
  git init -q "$work/src" && git -C "$work/src" fetch -q --depth 1 https://github.com/ardia-browser/ardia "refs/tags/$tag" && git -C "$work/src" checkout -q FETCH_HEAD && git -C "$work/src" apply "$here/nightly.patch" || { echo "FATAL source"; exit 1; }
  ( cd "$work/src" && CARGO_TARGET_DIR="$(cygpath -w "$work/target")" ARDIA_RELEASE_VERSION=0.2.53-nightly.5 cargo build --locked --profile ci-package -p ardia-app-host --target x86_64-pc-windows-msvc 2>&1 | tail -4 )
  cp "$work/target/x86_64-pc-windows-msvc/ci-package/ardia_app_host.dll" "$work/ArdiaApp.dll" || { echo "FATAL no app library"; exit 1; }
  echo "library built in ${SECONDS}s"; rm -rf "$work/target" "$work/src"
else
  lib=$(cygpath -u "${AGENT_DOWNLOADS:?start this with --download}")/$1; mkdir -p "$work/lib"
  tar -xzf "$lib/artifact.tgz" -C "$work/lib" && zstd -dq "$work/lib/nightly5-with-fix-ArdiaApp.dll.zst" -o "$work/ArdiaApp.dll" || { echo "FATAL no saved library"; exit 1; }
  [ "$(sha256sum "$work/ArdiaApp.dll" | cut -d' ' -f1)" = "$2" ] || { echo "FATAL the saved library's checksum"; exit 1; }
fi
cp -r "$work/before" "$work/after"; cp -f "$work/ArdiaApp.dll" "$work/after/ArdiaApp.dll"
timeout 300 node "$here/film.mjs" after "$after" "$wout"; rc=$?; echo "film after exit $rc"; [ $rc = 0 ] || bad=1
cd "$out"; cp /c/Windows/Fonts/segoeui.ttf font.ttf
crop=$(node -e 'const {wanted:w}=JSON.parse(require("fs").readFileSync("frame.json"));const x=Math.max(0,w.left+8),y=Math.max(0,w.top);const e=(n)=>n-n%2;console.log([e(Math.min(1440,w.left+w.width-8)-x),e(Math.min(900,w.top+w.height-8)-y),x,y].join(":"))'); echo "crop $crop"
label() { echo "crop=$crop,scale=1280:-2,pad=iw:ih+56:0:56:color=white,drawtext=fontfile=font.ttf:text='$1':x=20:y=14:fontsize=26:fontcolor=black"; }
b=$(label "Before - nightly 0.2.53-nightly.5"); a=$(label "After - same nightly with the fix (message still has the old wording)")
enc="-c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart"
ffmpeg -v error -y -ss 1.5 -i before-raw.mp4 -vf "$b" $enc before.mp4
ffmpeg -v error -y -ss 1.5 -i after-raw.mp4 -vf "$a" $enc after.mp4
ffmpeg -v error -y -i before.mp4 -i after.mp4 -filter_complex "[0:v][1:v]hstack=inputs=2:shortest=1[v]" -map "[v]" $enc before-after.mp4
for v in before after before-after; do ffprobe -v error -show_entries stream=width,height,nb_frames,r_frame_rate:format=duration -of csv=p=0 $v.mp4 | tr '\n' ' '; echo "$v"; done
for t in 0.3 2 4 6 7 8 10 13; do ffmpeg -v error -y -ss $t -i before-after.mp4 -frames:v 1 "frame-$t.png"; done
ffmpeg -v error -y -i before-after.mp4 -vf "fps=2,scale=640:-2,tile=4x8" -frames:v 1 sheet.png
rm -f font.ttf
cd "$repo"
scripts/gpui-checks.sh --crates ardia-app,ardia-state clippy; rc=$?; echo "RC clippy $rc"; [ $rc = 0 ] || bad=1
[ $bad = 0 ] && echo passed > "$out/result.txt" || echo failed > "$out/result.txt"; cat "$out/result.txt"
exit 0
