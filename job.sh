set -uo pipefail
O=$PWD/target/out; mkdir -p $O
cargo test --locked -p ardia-ui --lib --no-fail-fast -- split zoom popover popup site overlay toolbar cast extension > $O/ui.txt 2>&1
cargo clippy --locked -p ardia-ui --all-targets --no-deps -- -D warnings > $O/clippy.txt 2>&1; echo "clippy exit $?" >> $O/clippy.txt
git apply -R fix.patch
cargo test --locked -p ardia-ui --lib --no-fail-fast -- split_zoom_bubble > $O/without-fix.txt 2>&1
exit 0
