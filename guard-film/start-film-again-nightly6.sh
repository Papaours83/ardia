#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); sessions=$(cd "$here/../.." && pwd)
dry=0
for word in "$@"; do case "$word" in --dry-run) dry=1 ;; *) echo "usage, from the launch guard worktree: start-film-again-nightly6.sh [--dry-run]" >&2; exit 64 ;; esac; done
echo "Films nightly 6. This run builds the app library, which took 18 minutes last time."
start=(scripts/agent/run --ci --runner windows --timeout 7200 --artifact target/guard-film -- bash guard-film/film-again-nightly6.sh build)
printf 'command: %s\n' "${start[*]}"
[ $dry = 0 ] || { echo "dry run: nothing started"; exit 0; }
scratch="$sessions/wt-film-nightly6"; results="$sessions/guard-proof/results-film-nightly6"
[ ! -e "$scratch" ] && [ ! -e "$results" ] || { echo "NOTHING STARTED: $scratch or $results already exists" >&2; exit 1; }
git fetch -q origin main
git worktree add -q --detach "$scratch" fix/launch-guard-notice-does-not-block
cd "$scratch"
git checkout -q origin/main -- scripts/agent scripts/lib
git diff --cached --quiet || git commit -qm "Scratch: current runner scripts"
cp -R "$here" guard-film
"${start[@]}" || { echo "the job failed or didn't start; its checkout is $scratch" >&2; exit 1; }
cp -R target/guard-film "$results"
echo "results: $results"
[ "$(cat "$results/result.txt")" = passed ] || { echo "the filming job failed: read $results/run.log" >&2; exit 1; }
