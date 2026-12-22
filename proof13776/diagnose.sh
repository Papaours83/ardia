#!/bin/bash
export PATH="$HOME/.cargo/bin:$PATH"; set -o pipefail
G=third_party/gpui; T=$G/gpui_platform/tests/attached_macos.rs; mkdir -p target/diagnose; O=$PWD/target/diagnose
base=$(cat proof13776/base); git fetch -q --depth 1 origin "$base" || { echo "RESULT no base"; exit 1; }
flag() { perl -0pi -e 's/(        if std::env::args\(\)\.any\(\|arg\| arg == "--keyboard"\) \{)/        if std::env::args().any(|arg| arg == "--fade-only") {\n            own_window_fades_a_material_and_its_content_as_one_layer();\n            return;\n        }\n$1/' $T; [ "$(grep -c 'fade-only' $T)" = 1 ] || { echo "RESULT flag not added"; exit 1; }; }
make() {
  flag; cargo test --no-run -p gpui_platform --test attached_macos --message-format=json 2>$O/build-$1.log | python3 -c 'import json,sys
for l in sys.stdin:
    try: d=json.loads(l)
    except ValueError: continue
    if d.get("executable") and d.get("target",{}).get("name")=="attached_macos": print(d["executable"])' | tail -1 > /tmp/bin
  bin=$(cat /tmp/bin); [ -x "$bin" ] || { tail -60 $O/build-$1.log; echo "RESULT build failed $1"; exit 1; }
  cp "$bin" "/tmp/$1.bin"; echo "built $1"; git checkout -q -- $T
}
make change
git checkout -q "$base" -- $G && git diff --cached --stat -- $G | tail -1
make main
git checkout -q HEAD -- $G
cmp -s /tmp/main.bin /tmp/change.bin && { echo "RESULT both sides are the same program"; exit 1; }
one() { log=$O/$1$2-$3-$4.log; perl -e 'alarm 180; exec @ARGV' -- "/tmp/$1.bin" "$2" > "$log" 2>&1; rc=$?; [ $rc = 0 ] && rm -f "$log"; [ $rc = 0 ]; }
pair() {
  bc=0; bm=0
  for n in $(seq 1 "$2"); do
    if [ $((n % 2)) = 0 ]; then order="main change"; else order="change main"; fi
    for v in $order; do one $v "$1" "$3" $n || { [ $v = change ] && bc=$((bc+1)) || bm=$((bm+1)); }; done
  done
  echo "MEASURE $1 $3: change failed $bc of $2, main failed $bm of $2"
}
pair --material-onset 5 idle; pair --fade-only 10 idle
pids=(); for _ in $(seq 1 $(sysctl -n hw.ncpu)); do yes > /dev/null & pids+=($!); done
pair --material-onset 20 loaded; pair --fade-only 40 loaded
kill "${pids[@]}" 2>/dev/null; wait "${pids[@]}" 2>/dev/null
for l in $O/*-idle-*.log $O/*-loaded-*.log; do [ -f "$l" ] || continue; echo "--- $(basename $l)"; grep -a "panicked at" -A3 "$l" | cut -c1-6000; done
cargo clippy -p gpui_macos --features test-support --all-targets --no-deps --locked 2>&1 | grep -a -o -- "--> .*\.rs:[0-9]*" | sort -u > $O/clippy.txt
echo "clippy places $(wc -l < $O/clippy.txt), in changed files:"; grep "window/frame_drawable\|src/window\.rs\|src/gpui_macos\.rs" $O/clippy.txt | head -20
echo "RESULT measured"
