#!/bin/bash
set -uo pipefail
if [ -z "${CI:-}" ]; then echo "this changes the Dock and the menu bar: only on a CI Mac"; exit 1; fi
out="$PWD/target/f6-dock"
mkdir -p "$out"
sw_vers
clang++ -std=c++20 -fobjc-arc -O1 tools/f6-dock.mm -framework AppKit -framework QuartzCore -framework ApplicationServices -o "$out/dock" || exit 1
"$out/dock" 2>&1 | tee "$out/dock.txt"
clang++ -std=c++20 -O1 -dynamiclib tools/f6-lock-hold.mm -o "$out/libhold.dylib" -install_name @rpath/libhold.dylib
clang++ -std=c++20 -fobjc-arc -O1 tools/f6-lock.mm "$out/libhold.dylib" -Wl,-rpath,"$out" -framework AppKit -framework QuartzCore -o "$out/lock"
for w in refresh name visible uuid cgmode; do
  for q in frame screens device scale color rotation bounds gray builtin mouse window visible refresh name cgmode; do echo "$w $q cold"; done
done | xargs -P 4 -L 1 "$out/lock" > "$out/lock.tsv"
awk -F'\t' '{n++; h+=$8; if ($4 > 200) print "BLOCKED", $0} END {print n " lock runs, held " h}' "$out/lock.tsv"
"$out/lock" x x stress
