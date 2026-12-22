set -uo pipefail
B=f545706587a04161f6af940d93bd1ff5ac23ba6b
page=crates/ardia-ui/src/pages/downloads.rs; root=$PWD
mkdir -p /tmp/arms
cat scripts/agent-probe.rs >> crates/ardia-ui/src/tests/list_perf.rs
build() {
  cargo test --release --locked -p ardia-ui --lib --no-run --message-format=json 2>/tmp/err.log > /tmp/build.json || { tail -40 /tmp/err.log; grep -o '"rendered":"error[^}]*' /tmp/build.json | head -3; exit 1; }
  exe=$(python3 -c 'import json
for l in open("/tmp/build.json"):
    try: m=json.loads(l)
    except ValueError: continue
    if m.get("executable") and m.get("target",{}).get("name")=="ardia_ui": print(m["executable"])' | tail -1)
  cp "$exe" /tmp/arms/$1 && echo "BUILT $1"
}
one() {
  /tmp/arms/$1 --ignored --exact tests::list_perf::list_perf_$2 --nocapture >/tmp/one.log 2>&1 & pid=$!
  for i in $(seq $3); do kill -0 $pid 2>/dev/null || break; sleep 1; done
  if kill -0 $pid 2>/dev/null; then echo "SLOW $1 $2 after $3s"; sample $pid 5 -file /tmp/sample.txt >/dev/null 2>&1; sed -n '/Call graph/,/Total number/p' /tmp/sample.txt | cut -c1-230 | head -90; kill -9 $pid; fi
  wait $pid 2>/dev/null; echo "EXIT $1 $2 $?"
  grep '^PERF' /tmp/one.log | sed "s/^/ROW $1 /"; grep -E "panicked|FAILED" /tmp/one.log | head -5
}
build after
git fetch -q --depth 1 origin $B && git show $B:$page > $page || exit 1
build before
cd crates/ardia-ui
for r in 1 2 3 4 5 6; do
  if [ $((r%2)) = 0 ]; then t="before after"; else t="after before"; fi
  for a in $t; do one $a download_ticks 60; done
done
one after probe_ticks 180
echo BENCH DONE
