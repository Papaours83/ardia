set -uo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] && [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ] || { echo "REFUSED: this only runs on a Mac hosted by GitHub, never on one of our own"; exit 64; }
root=$PWD; out=$root/target/mac-both; mkdir -p "$out"; work=$(mktemp -d); kit=$work/kit; checks=$work/checks; cp -R "$(cd "$(dirname "$0")" && pwd)" "$kit"
. "$kit/job.env"; mine=$(git rev-parse HEAD); film=1
result() { grep -o "^$1 RESULT: \(PASSED\|FAILED\|NOT TESTED\)" "$out/password-result.txt" 2>/dev/null | cut -d" " -f3- | grep . || echo FAILED; }
clock() { echo "TIME $1: $(( SECONDS / 60 )) min $(( SECONDS % 60 )) s after the start"; }
download() {
  curl -fsSL --retry 3 -o "$work/$1.zip" "https://github.com/ardia-browser/ardia/releases/download/v$2/Ardia-$2.zip" || { echo "$2 didn't download"; return 1; }
  [ "$(shasum -a 256 "$work/$1.zip" | cut -d' ' -f1)" = "$3" ] || { echo "$2 has the wrong checksum"; return 1; }
  mkdir "$work/$1" && ditto -x -k "$work/$1.zip" "$work/$1" && codesign --verify --deep "$work/$1/Ardia.app" || { echo "$2 can't be unpacked or its signature is wrong"; return 1; }
}
echo "macOS $(sw_vers -productVersion)"
git worktree add -q --detach "$checks" "$mine" || { echo "PROBLEM no second checkout for the checks"; exit 1; }
clang -fobjc-arc -framework AppKit -framework CoreGraphics "$kit/display.m" -o "$work/display" && { "$work/display" > "$work/display.log" 2>&1 & display=$!; }
printf 'import ApplicationServices\nprint(AXIsProcessTrusted() ? "yes" : "no")\n' > "$work/ax.swift"; echo "ACCESSIBILITY permission: $(swift "$work/ax.swift" 2>/dev/null || echo unknown)"
( HOMEBREW_NO_AUTO_UPDATE=1 brew install -q ffmpeg; python3 -m venv "$work/venv" && "$work/venv/bin/pip" -q install pillow ) > "$work/tools.log" 2>&1 & tools=$!
download old "$old" "$oldsum" > "$work/download-old.log" 2>&1 & getold=$!
download new "$new" "$newsum" > "$work/download-new.log" 2>&1 & getnew=$!
wait $getold; gotold=$?; wait $getnew; gotnew=$?; cat "$work"/download-*.log; clock "downloads done"
password_part() {
  echo "=== PASSWORD (#10696): before $old, after $new, both as published"
  [ $gotold = 0 ] && [ $gotnew = 0 ] || { echo "PROBLEM a download is missing"; return 1; }
  cp "$kit/password-edit-check.mjs" "$checks/scripts/password-edit-check.mjs"; cd "$checks" || return 1
  scripts/agent/deadline --timeout 60 -- node scripts/password-edit-check.mjs "$work/new/Ardia.app" > "$out/password-release-signed.txt" 2>&1
  if grep -q '^FAIL .*ad hoc' "$out/password-release-signed.txt"; then echo "the check refuses the release-signed nightly, as it should"
  else cat "$out/password-release-signed.txt"; echo "PROBLEM the check didn't refuse the release-signed nightly"; return 1; fi
  for pair in before:old after:new; do
    side=${pair%:*}; source=${pair#*:}; copy=$work/copy-$side/Ardia.app; mkdir "$work/copy-$side"
    cp -cR "$work/$source/Ardia.app" "$copy" && codesign --force --deep -s - "$copy" >> "$work/copies.log" 2>&1 || { echo "PROBLEM the $side copy couldn't be signed"; return 1; }
    echo "--- $side, version $(plutil -extract CFBundleShortVersionString raw "$copy/Contents/Info.plist"), $(codesign -dvv "$copy" 2>&1 | grep '^Signature')"
    scripts/agent/deadline --timeout 600 -- node scripts/password-edit-check.mjs "$copy" > "$out/password-$side.txt" 2>&1; echo "EXIT $?" >> "$out/password-$side.txt"; cat "$out/password-$side.txt"
    scripts/lib/launchservices.sh forget "$copy" >> "$work/copies.log" 2>&1
  done
  codesign -dvv "$work/new/Ardia.app" 2>&1 | grep -q '^Signature=adhoc' && echo "PROBLEM the downloaded nightly was signed again" || echo "the downloaded nightly still has its own signature"
  node "$kit/passwords.mjs" "$out" | tee "$out/password-result.txt"
}
film_part() {
  echo "=== FILM (#13931): before $new as published, after $new's source with the icon fix"
  [ $gotnew = 0 ] || { echo "PROBLEM the nightly is missing"; return 1; }
  cd "$root" || return 1
  git cat-file -e "$base^{commit}" 2>/dev/null || git fetch -q --depth 1 origin "$base" || { echo "PROBLEM the nightly's source didn't download"; return 1; }
  git checkout -q -f --detach "$base" && git apply "$kit/icon.patch" || { echo "PROBLEM the icon fix doesn't apply"; return 1; }
  echo "changed in the source: $(git status --porcelain --untracked-files=no | tr '\n' ' ')"
  scripts/build-gpui-macos.sh --brand release --out "$work/after" > "$work/build.log" 2>&1; built=$?
  git checkout -q -f --detach "$mine"; clock "build done"
  [ $built = 0 ] || { grep -aE '^error|refus|fail' "$work/build.log" | head -20; tail -25 "$work/build.log"; echo "PROBLEM the after app didn't build"; return 1; }
  wait $tools || { tail -5 "$work/tools.log"; echo "PROBLEM ffmpeg or Pillow didn't install"; return 1; }
  for app in new after; do binary=$work/$app/Ardia.app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$work/$app/Ardia.app/Contents/Info.plist"); echo "SCRIPT in $app: fix $(LC_ALL=C grep -ac 'const sharpSide = 32' "$binary"), icon script $(LC_ALL=C grep -ac 'const touchRel' "$binary")"; done
  cat "$work/display.log" 2>/dev/null
  SCREEN_SCALE=$(osascript -l JavaScript -e 'ObjC.import("AppKit"); $.NSScreen.screens.js[0].backingScaleFactor' 2>/dev/null); export SCREEN_SCALE=${SCREEN_SCALE:-1}; echo "SCREEN SCALE while filming: $SCREEN_SCALE"
  export ICON_LOG=$out ICON_SITE=$kit/site.mjs ICON_WAIT=$kit/wait.mjs
  python3 "$kit/patch.py" || { echo "PROBLEM film-flow changed: patch.py no longer fits"; return 1; }
  scripts/agent/film-flow --scenario webkit-tab-icon --before "$work/new/Ardia.app" --after "$work/after/Ardia.app" --out "$out/side-by-side.mp4" --mode light --timeout-seconds 150 > "$work/film.log" 2>&1; echo "film exit $?"; tail -20 "$work/film.log"
  "$work/venv/bin/python" "$kit/zoom.py" "$out" "$SCREEN_SCALE" 2>&1 | tee "$out/drawn.txt"
  echo "REQUESTS"; sort "$out/requests.txt" 2>/dev/null | uniq -c
  node "$kit/wait.mjs" verdict "$out"
}
( password_part ); clock "password part done"
film_part; film=$?; clock "film part done"
cd "$root"; [ -n "${display:-}" ] && kill "$display" 2>/dev/null
cp "$work"/*.log "$out/" 2>/dev/null; git checkout -q -f --detach "$mine"; ls -la "$out"
echo "SUMMARY: film $([ $film = 0 ] && echo PASSED || echo FAILED), edit (#10696 B) $(result EDIT), offer (#10696 A) $(result OFFER)"
exit 0
