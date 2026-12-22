#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); sessions=$(cd "$here/../.." && pwd)
library=50993662937/agent-check-agent-1797922043-24641
sha=99455c02d6f207f257dfd207f9a9f161c1b885f7d5d36f14b9a8e9028664c39d
expires=1798011558
dry=0; build=0
for word in "$@"; do case "$word" in --dry-run) dry=1 ;; --build) build=1 ;; *) echo "usage, from the launch guard worktree: start-film-again.sh [--dry-run] [--build]" >&2; exit 64 ;; esac; done
left=$(( (expires - $(date +%s)) / 60 ))
if [ $build = 1 ]; then
  echo "This run builds the app library again, which took 18 minutes last time."
  start=(scripts/agent/run --ci --runner windows --timeout 7200 --artifact target/guard-film -- bash guard-film/film-again.sh build)
elif [ $left -le 0 ]; then
  echo "NOTHING STARTED: the saved app library expired on 23 December at 13:09 IST. Building it again takes about 18 more minutes. To do that, run: $0 --build" >&2
  exit 3
else
  echo "The saved app library is kept for $left more minutes, so this run needs no library build."
  [ $left -ge 60 ] || echo "WARNING: if the job waits in the queue longer than that, it stops at its download step. --build avoids that and takes about 18 more minutes." >&2
  start=(scripts/agent/run --ci --runner windows --timeout 5400 --download "$library" --artifact target/guard-film -- bash guard-film/film-again.sh "$library" "$sha")
fi
printf 'command: %s\n' "${start[*]}"
[ $dry = 0 ] || { echo "dry run: nothing started"; exit 0; }
scratch="$sessions/wt-film-again"; results="$sessions/guard-proof/results-film2"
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
