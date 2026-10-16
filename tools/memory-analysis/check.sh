#!/bin/bash
# Shared local/CI checks; synthetic files only, no profiling or app access.
set -euo pipefail
cd "$(dirname "$0")"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target}"
case "$CARGO_TARGET_DIR" in /*) ;; *) CARGO_TARGET_DIR="$PWD/$CARGO_TARGET_DIR" ;; esac
export PYTHONDONTWRITEBYTECODE=1
python="${PIVAN_HARNESS_PYTHON:-python3}"
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked
export PIVAN_HEAP_ANALYZER_BIN="$CARGO_TARGET_DIR/debug/pivan-heap-analyze"
"$python" -m unittest discover -s tests -v
