#!/bin/bash
# Run change-aware local CI profiles for Pivan task branches.
# This script is intentionally compatible with macOS /bin/bash 3.2.
set -e
set -o pipefail

cd "$(dirname "$0")/.."

# GUI Pi RPC sessions intentionally export reusable Pivan shell context for
# ordinary Bash tool calls. Local validation must remain checkout-isolated, so
# scrub those session roots and the Bash hook once the repository root is fixed.
unset PIVAN_WORKSPACE_ROOT
unset PIVAN_WORKTREE_ROOT
unset PIVAN_REPOSITORIES_ROOT
unset BASH_ENV

# Classification and later Python children must not create changed-path inputs.
export PYTHONDONTWRITEBYTECODE=1

UDEPS_TOOLCHAIN="${UDEPS_TOOLCHAIN:-nightly-2026-06-06}"
TIER="final"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --fast)
      TIER="fast"
      shift
      ;;
    --final)
      TIER="final"
      shift
      ;;
    --tier)
      if [ "$#" -lt 2 ]; then
        echo "Missing value for --tier" >&2
        exit 2
      fi
      TIER="$2"
      shift 2
      ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/local-full-ci.sh [--fast|--final|--tier fast|final]

Runs Pivan's change-aware local CI profile for the current task delta.
  --fast   cheap iteration feedback; not final pre-PR evidence
  --final  complete affected-domain pre-PR profile (default)
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if [ "$TIER" != "fast" ] && [ "$TIER" != "final" ]; then
  echo "Unsupported local CI tier: $TIER" >&2
  exit 2
fi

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

json_value() {
  python3 - "$decision_file" "$1" <<'PY'
import json
import sys
from pathlib import Path

payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
value = payload[sys.argv[2]]
if isinstance(value, bool):
    print("true" if value else "false")
elif isinstance(value, list):
    print(",".join(str(item) for item in value))
else:
    print(value)
PY
}

print_decision_summary() {
  python3 - "$decision_file" <<'PY'
import json
import sys
from pathlib import Path

payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
print(f"Tier: {payload['tier']}")
print(f"Profile: {payload['profile']}")
domains = payload.get("domains") or []
print("Domains: " + (", ".join(domains) if domains else "none"))
print(f"Applicable: {'yes' if payload['applicable'] else 'no'}")
print(f"Release notes changed: {'yes' if payload['release_notes_changed'] else 'no'}")
print(f"Classification failed: {'yes' if payload['classification_failed'] else 'no'}")
print(f"Reason: {payload['reason']}")
stages = payload.get("stages") or []
if stages:
    print("Stages selected:")
    for stage in stages:
        print(f"- {stage}")
else:
    print("Stages selected: none")
files = payload.get("files") or []
if files:
    print("Changed files:")
    for path in files:
        print(f"- {path}")
PY
}

run_tool_availability() {
  step "Tool availability"
  require_command python3
  case "$1" in
    frontend|full)
      require_command npm
      ;;
    rust)
      require_command npm
      require_command cargo
      require_command rustup
      ;;
    harness)
      ;;
  esac
}

run_npm_dependencies() {
  step "npm dependencies"
  npm ci --no-audit --no-fund
}

run_frontend_fast_checks() {
  step "Version consistency"
  npm run -s version:check

  step "JavaScript format"
  npm run -s format:js

  step "ESLint"
  npm run -s lint

  step "TypeScript/Vite build"
  npm run -s build
}

run_frontend_final_checks() {
  run_frontend_fast_checks

  step "Frontend tests (uninstrumented)"
  run_isolated_pivan_root_tests npm test

  step "Dead code check (knip)"
  npx knip --production
}

run_release_note_check() {
  step "Release-note fragments"
  python3 scripts/collect_release_note_fragments.py --check
}

run_harness_fast_checks() {
  step "Bash 3.2 compatibility"
  /bin/bash --version | head -n 1
  test "$(/bin/bash -c 'printf %s "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"')" = "3.2"
  find tools/pivan-harness/runtime -type f -name '*.sh' -print0 | xargs -0 /bin/bash -n

  step "Source CLI diagnostics"
  python3 tools/pivan-harness/cli.py --version
}

run_harness_final_checks() {
  step "Portable harness prerequisites"
  require_python_module pytest

  step "Portable harness tests"
  run_isolated_pivan_root_tests python3 -m pytest tools/pivan-harness/tests -q

  run_harness_fast_checks
}

run_rust_fast_checks() {
  step "Rust format"
  npm run -s format:rust

  step "Rust backend guardrails"
  python3 scripts/check-rust-backend-guardrails.py
}

run_rust_final_checks() {
  run_rust_fast_checks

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
      -D clippy::await_holding_refcell_ref \
      -D clippy::suspicious_command_arg_space \
      -D clippy::wildcard_imports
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
}

run_app_build() {
  step "Tauri app build (no raw DMG)"
  ./build-prod.sh --bundles app
}

decision_file="$(mktemp "${TMPDIR:-/tmp}/pivan-local-ci-decision.XXXXXX.json")"
trap 'rm -f "$decision_file"' EXIT HUP INT TERM

step "Classification"
python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD --tier "$TIER" --json >"$decision_file"
print_decision_summary

if [ "$TIER" = "fast" ]; then
  echo "Fast local CI is iteration feedback only; it is not final pre-PR validation evidence."
fi

profile="$(json_value profile)"
applicable="$(json_value applicable)"

if [ "$applicable" != "true" ]; then
  if [ "$profile" = "exempt" ]; then
    run_release_note_check
  fi
  printf '\n✅ Pivan %s local CI profile not applicable for selected paths\n' "$TIER"
  exit 0
fi

case "$profile:$TIER" in
  frontend:fast)
    run_tool_availability frontend
    run_npm_dependencies
    run_frontend_fast_checks
    run_release_note_check
    ;;
  frontend:final)
    run_tool_availability frontend
    run_npm_dependencies
    run_frontend_final_checks
    run_release_note_check
    ;;
  rust:fast)
    run_tool_availability rust
    run_rust_fast_checks
    run_release_note_check
    ;;
  rust:final)
    run_tool_availability rust
    run_rust_final_checks
    run_release_note_check
    ;;
  harness:fast)
    run_tool_availability harness
    run_harness_fast_checks
    run_release_note_check
    ;;
  harness:final)
    run_tool_availability harness
    run_harness_final_checks
    run_release_note_check
    ;;
  full:fast)
    run_tool_availability full
    run_npm_dependencies
    run_frontend_fast_checks
    run_release_note_check
    run_harness_fast_checks
    run_rust_fast_checks
    ;;
  full:final)
    run_tool_availability full
    run_npm_dependencies
    run_frontend_final_checks
    run_release_note_check
    run_harness_final_checks
    run_rust_final_checks
    run_app_build
    ;;
  *)
    echo "Unsupported local CI profile/tier: $profile/$TIER" >&2
    exit 2
    ;;
esac

printf '\n✅ Pivan %s local CI profile passed (%s)\n' "$TIER" "$profile"
