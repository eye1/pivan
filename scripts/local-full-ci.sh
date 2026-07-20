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

step "Applicability"
python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD

step "Tool availability"
require_command python3
require_command npm
require_command cargo
require_command rustup
if ! cargo llvm-cov --version >/dev/null 2>&1; then
  echo "Missing cargo-llvm-cov. Install it with: cargo install cargo-llvm-cov" >&2
  exit 1
fi
if ! cargo +"$UDEPS_TOOLCHAIN" udeps --version >/dev/null 2>&1; then
  echo "Missing cargo-udeps for $UDEPS_TOOLCHAIN." >&2
  echo "Install with: rustup toolchain install $UDEPS_TOOLCHAIN -c rust-src && cargo +$UDEPS_TOOLCHAIN install cargo-udeps --locked --version 0.1.61" >&2
  exit 1
fi

step "Bash 3.2 compatibility"
/bin/bash --version | head -n 1
test "$(/bin/bash -c 'printf %s "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"')" = "3.2"
find tools/pivan-harness/runtime -type f -name '*.sh' -print0 | xargs -0 /bin/bash -n

step "npm dependencies"
npm ci --no-audit --no-fund

step "Version consistency"
npm run -s version:check

step "Node push checks — format (cacheless), lint, build, knip"
npm run -s format:js:ci
npm run -s lint
npm run -s build
npx knip --production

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
cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1

step "cargo-udeps"
cargo +"$UDEPS_TOOLCHAIN" udeps --manifest-path src-tauri/Cargo.toml --all-targets

step "Frontend coverage"
npm run -s test:coverage

step "Rust coverage"
RUST_TEST_THREADS=1 cargo llvm-cov --manifest-path src-tauri/Cargo.toml --json --summary-only --output-path rust-coverage-summary.json

step "Tauri app build (no raw DMG)"
./build-prod.sh --bundles app

printf '\n✅ Pivan local full CI profile passed\n'
