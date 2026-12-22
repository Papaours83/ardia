#!/usr/bin/env bash
set -euo pipefail
run=${1:?the Engine CI run ID}; want=${2:?the Windows engine key of the branch}; into=${3:?an empty folder}
die() { echo "FATAL $*" >&2; exit 1; }
unixy() { if command -v cygpath >/dev/null; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
artifact=engine-dev-win-x64; asset=ardia-chromium-win-x64.zip
from="$(unixy "${AGENT_DOWNLOADS:?start this with --download $run/$artifact}")/$run/$artifact"
[ -d "$from" ] || die "no $artifact of run $run in AGENT_DOWNLOADS"
for file in engine-key SHA256SUMS "$asset"; do [ -f "$from/$file" ] || die "$artifact holds no $file"; done
key=$(tr -d '\r\n' <"$from/engine-key"); [ "$key" = "$want" ] || die "the engine's key is $key, not $want"
listed=$(tr -d '\r' <"$from/SHA256SUMS" | awk -v f="$asset" '$2 == f || $2 == "*" f { print $1 }')
[ -n "$listed" ] && [ "$listed" = "$(sum "$from/$asset")" ] || die "$asset doesn't match SHA256SUMS"
mkdir -p "$into"
if command -v cygpath >/dev/null; then "$(unixy "$SYSTEMROOT")/System32/tar.exe" -xf "$(cygpath -w "$from/$asset")" -C "$(cygpath -w "$into")"; else unzip -q "$from/$asset" -d "$into"; fi
[ -f "$into/chrome-win/chrome.exe" ] && [ -f "$into/chrome-win/chrome.dll" ] || die "$asset holds no chrome-win/chrome.exe and chrome.dll"
echo "$into/chrome-win"
