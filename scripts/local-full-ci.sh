#!/bin/bash
# Run the required local full CI profile for Pivan Tauri/build-impacting changes.
# This script is intentionally compatible with macOS /bin/bash 3.2.
set -e
set -o pipefail

cd "$(dirname "$0")/.."

UDEPS_TOOLCHAIN="${UDEPS_TOOLCHAIN:-nightly-2026-06-06}"

step() {
  printf '\n━━━ %s ━━━\n' "$1"
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Missing required command: $1" >&2
    echo "Install the project prerequisites, then rerun scripts/local-full-ci.sh." >&2
    exit 1
  fi
}

require_python_module() {
  if ! python3 - "$1" <<'PY'
import importlib.util
import sys

module = sys.argv[1]
if importlib.util.find_spec(module) is None:
    sys.exit(1)
PY
  then
    echo "Missing required Python module: $1" >&2
    echo "Install it in this checkout's Python environment, for example: python3 -m pip install $1" >&2
    echo "Then rerun scripts/local-full-ci.sh." >&2
    exit 1
  fi
}

run_isolated_pivan_root_tests() {
  env \
    -u PIVAN_WORKSPACE_ROOT \
    -u PIVAN_WORKTREE_ROOT \
    -u PIVAN_REPOSITORIES_ROOT \
    "$@"
}

step "Applicability"
python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD

step "Tool availability"
require_command python3
require_command npm
require_command cargo
require_command rustup

step "npm dependencies"
npm ci --no-audit --no-fund

step "Version consistency"
npm run -s version:check

step "JavaScript format"
npm run -s format:js

step "ESLint"
npm run -s lint

step "TypeScript/Vite build"
npm run -s build

step "Frontend tests (uninstrumented)"
run_isolated_pivan_root_tests npm test

step "Dead code check (knip)"
npx knip --production

step "Release-note fragments"
python3 scripts/collect_release_note_fragments.py --check

step "Portable harness prerequisites"
require_python_module pytest

step "Portable harness tests"
run_isolated_pivan_root_tests python3 -m pytest tools/pivan-harness/tests -q

step "Bash 3.2 compatibility"
/bin/bash --version | head -n 1
test "$(/bin/bash -c 'printf %s "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"')" = "3.2"
find tools/pivan-harness/runtime -type f -name '*.sh' -print0 | xargs -0 /bin/bash -n

step "Rust format"
npm run -s format:rust

step "Rust backend guardrails"
python3 scripts/check-rust-backend-guardrails.py

step "Rust clippy"
(
  cd src-tauri
  cargo clippy --all-targets -- \
    -D warnings \
    -W unreachable_pub \
    -D clippy::dbg_macro \
    -D clippy::todo \
    -D clippy::unimplemented \
    -D clippy::await_holding_lock \
    -D clippy::await_holding_refcell_ref
)

step "Rust build"
(
  cd src-tauri
  RUSTFLAGS="-D warnings -W unreachable-pub" cargo build
)

step "Rust tests"
run_isolated_pivan_root_tests cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1

step "cargo-udeps"
if ! cargo +"$UDEPS_TOOLCHAIN" udeps --version >/dev/null 2>&1; then
  echo "Missing cargo-udeps for $UDEPS_TOOLCHAIN." >&2
  echo "Install with: rustup toolchain install $UDEPS_TOOLCHAIN -c rust-src && cargo +$UDEPS_TOOLCHAIN install cargo-udeps --locked --version 0.1.61" >&2
  exit 1
fi
cargo +"$UDEPS_TOOLCHAIN" udeps --manifest-path src-tauri/Cargo.toml --all-targets

step "Frontend coverage"
run_isolated_pivan_root_tests npm run -s test:coverage

step "Rust coverage"
if ! cargo llvm-cov --version >/dev/null 2>&1; then
  echo "Missing cargo-llvm-cov. Install it with: cargo install cargo-llvm-cov" >&2
  exit 1
fi
RUST_TEST_THREADS=1 run_isolated_pivan_root_tests cargo llvm-cov --manifest-path src-tauri/Cargo.toml --json --summary-only --output-path rust-coverage-summary.json

step "Tauri app build (no raw DMG)"
./build-prod.sh --bundles app

printf '\n✅ Pivan local full CI profile passed\n'
