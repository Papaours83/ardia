#!/usr/bin/env bash
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); repo=$PWD
run=${1:?the Engine CI run ID}; key=${2:?the Windows engine key of the branch}
out="$repo/target/guard-engine"; mkdir -p "$out"
work=$(cygpath -u "${RUNNER_TEMP:?}")/guard-engine; mkdir -p "$work"
exec > >(tee "$out/run.log") 2>&1
engine=$(bash "$here/pick-engine.sh" "$run" "$key" "$work/engine") || exit 1
echo "engine of run $run, key $key, in $engine"
cargo build --locked --profile ci-package -p ardia-app-host --target x86_64-pc-windows-msvc 2>&1 | tail -4
dll="$repo/target/x86_64-pc-windows-msvc/ci-package/ardia_app_host.dll"; [ -f "$dll" ] || { echo "FATAL no app library"; exit 1; }
pwsh -NoProfile -File scripts/windows/assemble-gpui.ps1 -Engine "$(cygpath -w "$engine")" -AppDll "$(cygpath -w "$dll")" -LauncherName Ardia.exe -Out "$(cygpath -w "$work/app")" || { echo "FATAL assemble"; exit 1; }
timeout 500 node "$here/notice-check.mjs" notice "$(cygpath -w "$work/app")" "$(cygpath -w "$out")"; rc=$?
echo "notice check exit $rc"; [ $rc = 0 ] && echo passed > "$out/result.txt" || echo failed > "$out/result.txt"; exit 0
