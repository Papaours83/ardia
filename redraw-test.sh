#!/bin/bash
set -u
git log -1 --format='source %H'
cargo test --locked -p ardia-ui --lib -- command_redraw --nocapture 2>&1 | grep -E "^test |test result|panicked|^error|takes the|reaches|command_redraw:" | head -20
