#!/usr/bin/env bash
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); t=$(mktemp -d); trap 'rm -rf "$t"' EXIT; bad=0
key=$(printf 'a%.0s' $(seq 40))
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi; }
make() {
  d="$t/$1/agent downloads"; a="$d/123/engine-dev-win-x64"; mkdir -p "$a" "$t/$1/zip/chrome-win/locales"
  echo launcher >"$t/$1/zip/chrome-win/chrome.exe"; echo engine >"$t/$1/zip/chrome-win/chrome.dll"; echo pak >"$t/$1/zip/chrome-win/locales/en-US.pak"
  (cd "$t/$1/zip" && zip -qr "$a/ardia-chromium-win-x64.zip" chrome-win); echo "$key" >"$a/engine-key"; (cd "$a" && sum ardia-chromium-win-x64.zip >SHA256SUMS)
}
check() {
  got=$(AGENT_DOWNLOADS="$t/$1/agent downloads" bash "$here/pick-engine.sh" "${4:-123}" "$key" "$t/$1/out" 2>&1); rc=$?
  if [ "$rc" = "$2" ] && [[ "$got" == *"$3"* ]]; then echo "ok   $1: ${got##*/}"; else echo "FAIL $1: exit $rc: $got"; bad=1; fi
}
make good; check good 0 "/out/chrome-win"; [ -f "$t/good/out/chrome-win/locales/en-US.pak" ] || { echo "FAIL good: not unpacked"; bad=1; }
make windows-line-ends; printf '%s\r\n' "$key" >"$a/engine-key"; printf '%s\r\n' "$(cd "$a" && sum ardia-chromium-win-x64.zip)" >"$a/SHA256SUMS"; check windows-line-ends 0 "/out/chrome-win"
make other-branch; printf 'b%.0s' $(seq 40) >"$a/engine-key"; check other-branch 1 "the engine's key is"
make damaged; echo x >>"$a/ardia-chromium-win-x64.zip"; check damaged 1 "doesn't match SHA256SUMS"
make unlisted; echo >"$a/SHA256SUMS"; check unlisted 1 "doesn't match SHA256SUMS"
make other-run; check other-run 1 "no engine-dev-win-x64 of run 999" 999
make sealed; rm "$a"/*; touch "$a/ardia-chromium-win-x64.zip.age" "$a/SHA256SUMS.age" "$a/meta.json"; check sealed 1 "holds no engine-key"
got=$(env -u AGENT_DOWNLOADS bash "$here/pick-engine.sh" 123 "$key" "$t/none" 2>&1) && { echo "FAIL no --download: passed"; bad=1; } || echo "ok   no --download: ${got##*: }"
echo "result $bad"; exit $bad
