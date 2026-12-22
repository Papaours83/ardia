root=$PWD; out=$root/target/quit-f9; mkdir -p "$out"; r=$out/report.txt; : > "$r"
say() { echo "$*" | tee -a "$r"; }
say "$(cat ci-quit/commits.txt)"
say "threads: $(nproc) cores, RUST_TEST_THREADS=${RUST_TEST_THREADS:-unset}, as in the failing run"
git apply ci-quit/all.patch || { say "couldn't apply the fixes"; exit 1; }
cargo test -p ardia-app --lib > "$out/all.log" 2>&1; c=$?
say "== all ardia-app library tests: exit $c | $(grep -a '^test result' "$out/all.log" | cut -c1-110)"
grep -aE '^test (coordinator::tests::(rejected_update_holds|system_quit_|unnumbered_automatic|user_and_system_quit)|automation_rules::tests::a_torn)' "$out/all.log" | tee -a "$r"
grep -aE '^error' "$out/all.log" | head -20 | tee -a "$r"
awk '/^    [a-zA-Z0-9_:]+$/ { print "   failed: " $1 }' "$out/all.log" | sort -u | tee -a "$r"
awk '/^---- .* stdout ----$/ { on = 1 } /^failures:$/ { on = 0 } on' "$out/all.log" | tee "$out/messages.txt" | head -c 60000
[ $c = 0 ] && grep -qa '^test result: ok' "$out/all.log"
