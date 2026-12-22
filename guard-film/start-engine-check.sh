#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
dry=0; [ "${1:-}" != --dry-run ] || { dry=1; shift; }
run=${1:?usage, from the launch guard worktree: start-engine-check.sh [--dry-run] RUN_ID ENGINE_COMMIT}; commit=${2:?the commit the engine was built from}
die() { echo "start-engine-check: $*" >&2; exit 1; }
[[ "$run" =~ ^[0-9]{1,20}$ ]] || die "$run isn't a run ID"
commit=$(git rev-parse --verify -q "$commit^{commit}") || die "this checkout doesn't have that commit: fetch its branch first"
main=scripts/windows/engine/src/ardia/win/main.cc
git show "$commit:$main" | grep -q 'BindOnce(&HoldRecoveryNoticeOpen' || die "${commit:0:10} doesn't have the #13814 change in $main"
[ -z "$(git status --porcelain)" ] || die "commit or remove local changes first"
key=$(engine/engine-key.sh --platform win "$commit")
[[ "$key" =~ ^[0-9a-f]{40}$ ]] || die "no Windows engine key for ${commit:0:10}"
echo "engine: run $run, commit ${commit:0:10}, key $key"
echo "app library: $(git log -1 --format='%h %s')"
start=(scripts/agent/run --ci --runner windows --timeout 5400 --download "$run/engine-dev-win-x64" --artifact target/guard-engine -- bash guard-film/engine-check.sh "$run" "$key")
[ "$dry" = 0 ] || { printf 'would run: %s\n' "${start[*]}"; exit 0; }
trap 'rm -rf guard-film' EXIT
cp -R "$here" guard-film
rm -rf target/guard-engine
"${start[@]}"
[ "$(cat target/guard-engine/result.txt)" = passed ] || die "the check failed: read target/guard-engine/run.log"
