#!/bin/bash
# Run change-aware local CI profiles for Pivan task branches.
# This script is intentionally compatible with macOS /bin/bash 3.2.
set -e
set -o pipefail

# Shell-native coarse wall time: no extra interpreter/process for each stage.
ci_started=$SECONDS
stage_started=$SECONDS
current_stage="Initialization"
timing_outcome=""

cd "$(dirname "$0")/.."

# Capture the managed identity before scrubbing session routing. Keep it private;
# nested tests receive a Python-only adapter, never the session runtime overrides.
local_ci_python="${PIVAN_HARNESS_PYTHON:-}"
local_ci_task="${PIVAN_TASK_PATH:-}"
local_ci_source="${PIVAN_SOURCE_WORKTREE:-}"
local_ci_root="$(pwd -P)"
case "$local_ci_root" in
  */Library/Application\ Support/com.pivan.app/worktrees/*) local_ci_app_worktree=1 ;;
  *) local_ci_app_worktree= ;;
esac
if [ -z "$local_ci_python" ] && { [ -n "$local_ci_task" ] || [ -n "$local_ci_source" ] || [ -n "$local_ci_app_worktree" ]; } && [ -x /Library/Pivan/python/bin/python3 ]; then
  local_ci_python=/Library/Pivan/python/bin/python3
fi
local_ci_scratch="${PIVAN_TASK_SCRATCH:-}"
evidence_context="${PIVAN_LOCAL_CI_EVIDENCE:-}"
original_args=("$@")
force_fresh=false
current_reused=false

# Resolve checkout identity above before removing inherited Pi routing. A hook
# may already have run at Bash startup; prevent onward reinjection, not arbitrary
# pre-entry side effects. Keep PATH, compiler/cache and unrelated build controls.
clear_pivan_session_context() {
  unset BASH_ENV PIVAN_WORKSPACE_ROOT PIVAN_WORKTREE_ROOT PIVAN_REPOSITORIES_ROOT
  unset PIVAN_LOCAL_CI_EVIDENCE
  unset PIVAN_MANAGED_GIT_TOOLS_ROOT
  unset PIVAN_TASK_PATH PIVAN_TASK_SCRATCH PIVAN_EPIC_PATH PIVAN_EPIC_ID PIVAN_REPO_NAME PIVAN_REPO_PATH
  unset PIVAN_GUI_PATH PIVAN_TASK_CREATED_CHANNEL PIVAN_TASK_SUCCESSOR_CHANNEL PIVAN_TASK_START_CHANNEL
  unset PIVAN_HARNESS_PYTHON PIVAN_HARNESS_RUNTIME_ROOT PIVAN_HARNESS_PACKAGE_ROOT
  local key
  # Bash 3.2 prefix expansion covers default, indexed and future source routing.
  for key in "${!PIVAN_SOURCE_@}"; do
    unset "$key"
  done
}
clear_pivan_session_context

# Classification and later Python children must not create changed-path inputs.
export PYTHONDONTWRITEBYTECODE=1

UDEPS_TOOLCHAIN="${UDEPS_TOOLCHAIN:-nightly-2026-06-06}"
TIER="final"
focused=false
targeted=false
sync_from=""
diagnostic_all=false
tier_selected=false

while [ "$#" -gt 0 ]; do
  case "$1" in
    --force-fresh)
      force_fresh=true
      shift
      ;;
    --fast)
      tier_selected=true
      TIER="fast"
      shift
      ;;
    --final)
      tier_selected=true
      TIER="final"
      shift
      ;;
    --tier)
      tier_selected=true
      if [ "$#" -lt 2 ]; then
        echo "Missing value for --tier" >&2
        exit 2
      fi
      TIER="$2"
      shift 2
      ;;
    --targeted-final)
      targeted=true
      shift
      ;;
    --sync-from)
      if [ "$#" -lt 2 ]; then echo "Missing value for --sync-from" >&2; exit 2; fi
      sync_from="$2"
      shift 2
      ;;
    --diagnostic-all)
      diagnostic_all=true
      shift
      ;;
    --focused)
      shift
      if [ "$tier_selected" = true ] || [ "${1:-}" != "--" ] || [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "Usage: scripts/local-full-ci.sh --focused -- command [args...] (no tier options)" >&2
        exit 2
      fi
      shift
      focused=true
      break
      ;;
    -h|--help)
      cat <<'EOF'
Usage: scripts/local-full-ci.sh [--fast|--final|--tier fast|final]

Runs Pivan's change-aware local CI profile for the current task delta.
  --fast   cheap iteration feedback; not final pre-PR evidence
  --final  complete affected-domain pre-PR profile (default)
  --force-fresh  execute every selected final stage; ignore reusable successes
  --targeted-final --sync-from <saved-pre-sync-base-sha>
           reviewed fresh targeted final checks; unsupported impact refuses with full-profile guidance
  --diagnostic-all  complete portable pytest diagnostics rather than first-failure termination
  PIVAN_PYTHON_TIER=routine|exhaustive  retained Python selection (default routine)
  PIVAN_HARNESS_WORKERS=1..6          top-level workers (default 6; 1 is serial)
  --focused -- command [args...]
           isolated focused feedback only; no classification, installs or final evidence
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

if [ "$force_fresh" = true ] && { [ "$TIER" != "final" ] || [ "$focused" = true ]; }; then
  echo "--force-fresh requires a final profile" >&2
  exit 2
fi

if [ "$targeted" = true ]; then
  if [ "$focused" = true ] || [ "$tier_selected" = true ] || [ "$force_fresh" = true ] || [ "$diagnostic_all" = true ] || [ -z "$sync_from" ]; then
    echo "--targeted-final requires only --sync-from <saved-base-sha>; no arbitrary command/tier options" >&2
    exit 2
  fi
elif [ -n "$sync_from" ]; then
  echo "--sync-from requires --targeted-final" >&2
  exit 2
fi
if [ "$diagnostic_all" = true ] && { [ "$TIER" != "final" ] || [ "$focused" = true ]; }; then
  echo "--diagnostic-all requires a complete final profile" >&2
  exit 2
fi

# The coordinator owns the checkout lock, bounded records and current manifest.
# Test children never receive its routing. Unscoped contributors remain fresh.
# Delegate before allocating invocation scratch so exec cannot leak adapters.
if [ -z "$evidence_context" ] && [ -d "$local_ci_task" ] && [ -d "$local_ci_scratch" ]; then
  evidence_python="${local_ci_python:-$(command -v python3)}"
  evidence_options=()
  if [ -n "$local_ci_python" ]; then evidence_options+=(--python "$local_ci_python"); fi
  if [ "$force_fresh" = true ]; then evidence_options+=(--force-fresh); fi
  if [ "$TIER" != "final" ] || [ "$focused" = true ] || [ "$targeted" = true ]; then evidence_options+=(--iteration); fi
  exec "$evidence_python" scripts/local_ci_stage_evidence.py run \
    --task "$local_ci_task" --scratch "$local_ci_scratch" "${evidence_options[@]}" \
    -- /bin/bash scripts/local-full-ci.sh "${original_args[@]}"
fi

evidence_event() {
  if [ -n "$evidence_context" ]; then
    python3 scripts/local_ci_stage_evidence.py event "$evidence_context" "$@"
  fi
}

reuse_stage() {
  if [ -z "$evidence_context" ] || [ "$TIER" != "final" ] || [ "$focused" = true ]; then return 1; fi
  local status=0
  evidence_event reuse || status=$?
  case "$status" in
    0) current_reused=true; return 0 ;;
    10) return 1 ;;
    *) exit "$status" ;;
  esac
}

report_stage_timing() {
  printf 'Local CI timing: stage=%s elapsed=%ss outcome=%s status=%s\n' \
    "$current_stage" "$((SECONDS - stage_started))" "$1" "$2" >&2 || true
}

step() {
  evidence_event finish 0
  if [ "$current_reused" = true ]; then report_stage_timing reused 0; else report_stage_timing passed 0; fi
  current_reused=false
  current_stage="$1"
  stage_started=$SECONDS
  evidence_event begin "$1"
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
  # Exercise the same interpreter/module entry point as the selected suite;
  # find_spec alone accepts broken imports and unusable pytest installations.
  if ! python3 -m "$1" --version; then
    echo "Missing or unusable Python module: $1" >&2
    printf 'Selected Python: %s\n' "$(command -v python3)" >&2
    python3 - <<'PY' >&2
import sys
print(f"Python executable: {sys.executable}")
print(f"Python version: {sys.version.split()[0]}")
PY
    if [ -n "$local_ci_python" ]; then
      printf 'Repair the installer-managed Python/pytest runtime with Install Pivan.pkg: %s\n' "$local_ci_python" >&2
    else
      echo "Install it in this checkout's Python environment, for example: python3 -m pip install $1" >&2
    fi
    echo "Then rerun scripts/local-full-ci.sh." >&2
    exit 1
  fi
}

require_harness_workers() {
  harness_workers="${PIVAN_HARNESS_WORKERS:-6}"
  harness_python_tier="${PIVAN_PYTHON_TIER:-routine}"
  case "$harness_python_tier" in
    routine|exhaustive) ;;
    *) echo "PIVAN_PYTHON_TIER must be routine or exhaustive (default routine)." >&2; return 2 ;;
  esac
  case "$harness_workers" in
    1|2|3|4|5|6) ;;
    *) echo "PIVAN_HARNESS_WORKERS must be an integer from 1 to 6 (default 6)." >&2; return 2 ;;
  esac
  harness_worker_args=()
  if [ "$harness_workers" -gt 1 ]; then
    if ! python3 -c 'import xdist, execnet'; then
      echo "Parallel harness checks require pinned pytest-xdist/execnet; repair the managed runtime or install scripts/pivan-python-requirements.txt in a checkout-local venv. Use PIVAN_HARNESS_WORKERS=1 for explicit serial execution." >&2
      return 1
    fi
    harness_worker_args=(-n "$harness_workers" --dist=load --max-worker-restart=0)
  fi
  printf 'Portable harness scheduling: workers=%s tier=%s (no worker retries)\n' "$harness_workers" "$harness_python_tier"
}

run_isolated_pivan_root_tests() {
  (
    clear_pivan_session_context
    "$@"
  )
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

# Resolve once, then use this same child environment for probes and udeps.
# Explicit compiler selection also defeats Homebrew-first PATH and Cargo config
# compiler overrides, without changing the stable stages or the caller's shell.
run_udeps_toolchain() {
  env RUSTUP_AUTO_INSTALL=0 RUSTUP_TOOLCHAIN="$UDEPS_TOOLCHAIN" \
    RUSTC="$UDEPS_RUSTC" RUSTDOC="$UDEPS_RUSTDOC" \
    "$UDEPS_CARGO" "$@"
}

udeps_preflight_error() {
  printf 'Rust final preflight: %s\n' "$1" >&2
  tail -n 20 "$udeps_probe_dir/diagnostic.log" | cut -c 1-300 >&2
  printf '%s\n' "$2" >&2
  exit 1
}

resolve_udeps_executable() {
  local executable
  if ! executable="$(RUSTUP_AUTO_INSTALL=0 rustup which --toolchain "$UDEPS_TOOLCHAIN" "$1" 2>"$udeps_probe_dir/diagnostic.log")"; then
    udeps_preflight_error "Unavailable toolchain/component: $UDEPS_TOOLCHAIN ($1)." \
      "Check rustup toolchain list; install with: rustup toolchain install $UDEPS_TOOLCHAIN -c rust-src"
  fi
  if [ ! -x "$executable" ]; then
    udeps_preflight_error "Unavailable $1 executable: $executable" \
      "Repair the $UDEPS_TOOLCHAIN toolchain installation with rustup."
  fi
  printf '%s\n' "$executable"
}

run_rust_final_preflight() {
  step "Rust final prerequisites"
  require_command cargo
  require_command rustup
  udeps_probe_dir="$(mktemp -d "${TMPDIR:-/tmp}/pivan-udeps-preflight.XXXXXX")"
  UDEPS_CARGO="$(resolve_udeps_executable cargo)"
  UDEPS_RUSTC="$(resolve_udeps_executable rustc)"
  UDEPS_RUSTDOC="$(resolve_udeps_executable rustdoc)"
  printf 'Selected udeps toolchain: %s\nCargo: %s\nrustc: %s\nrustdoc: %s\n' \
    "$UDEPS_TOOLCHAIN" "$UDEPS_CARGO" "$UDEPS_RUSTC" "$UDEPS_RUSTDOC"
  if { [ -n "${RUSTC:-}" ] && [ "$RUSTC" != "$UDEPS_RUSTC" ]; } || \
     { [ -n "${RUSTDOC:-}" ] && [ "$RUSTDOC" != "$UDEPS_RUSTDOC" ]; }; then
    echo "Using selected RUSTC/RUSTDOC for nightly children only; inherited compiler overrides remain unchanged for stable stages."
  fi

  if ! run_udeps_toolchain --version >"$udeps_probe_dir/diagnostic.log" 2>&1; then
    udeps_preflight_error "Selected Cargo invocation failed ($UDEPS_TOOLCHAIN)." \
      "Repair the selected toolchain; no Cargo +toolchain proxy is required."
  fi
  local compiler_version doc_version
  if ! compiler_version="$(env RUSTUP_AUTO_INSTALL=0 RUSTUP_TOOLCHAIN="$UDEPS_TOOLCHAIN" "$UDEPS_RUSTC" -vV 2>"$udeps_probe_dir/diagnostic.log")"; then
    udeps_preflight_error "Selected rustc invocation failed ($UDEPS_TOOLCHAIN)." "Repair the selected rustc component."
  fi
  if ! doc_version="$(env RUSTUP_AUTO_INSTALL=0 RUSTUP_TOOLCHAIN="$UDEPS_TOOLCHAIN" "$UDEPS_RUSTDOC" --version 2>"$udeps_probe_dir/diagnostic.log")"; then
    udeps_preflight_error "Selected rustdoc invocation failed ($UDEPS_TOOLCHAIN)." "Repair the selected rustdoc component."
  fi
  printf '%s\n%s\n' "$compiler_version" "$doc_version"
  case "$compiler_version" in
    *-nightly*) ;;
    *) udeps_preflight_error "Incompatible compiler: selected rustc is not nightly." \
         "Select an installed nightly with UDEPS_TOOLCHAIN (default: nightly-2026-06-06)." ;;
  esac
  if ! run_udeps_toolchain udeps --version >"$udeps_probe_dir/diagnostic.log" 2>&1; then
    if grep -q 'no such command:.*udeps' "$udeps_probe_dir/diagnostic.log"; then
      udeps_preflight_error "Missing cargo-udeps for $UDEPS_TOOLCHAIN." \
        "Install with: rustup run $UDEPS_TOOLCHAIN cargo install cargo-udeps --locked --version 0.1.61"
    fi
    udeps_preflight_error "cargo-udeps invocation failed ($UDEPS_TOOLCHAIN)." \
      "Inspect the diagnostic above; verify: rustup run $UDEPS_TOOLCHAIN cargo udeps --version"
  fi

  # A version-only udeps probe cannot detect a stable compiler selected by a
  # wrapper. Compile a dependency-free crate offline with the nightly flag used
  # by udeps. Cargo retains configured compiler-cache wrappers; incompatible
  # wrappers/configuration fail here rather than after the project test suite.
  printf '[package]\nname = "pivan-udeps-preflight"\nversion = "0.0.0"\nedition = "2021"\n[workspace]\n[lib]\npath = "lib.rs"\n' >"$udeps_probe_dir/Cargo.toml"
  printf 'pub fn preflight() {}\n' >"$udeps_probe_dir/lib.rs"
  if ! run_udeps_toolchain rustc --offline --manifest-path "$udeps_probe_dir/Cargo.toml" \
      --target-dir "$udeps_probe_dir/target" --lib -- -Z binary-dep-depinfo \
      >"$udeps_probe_dir/diagnostic.log" 2>&1; then
    udeps_preflight_error "Incompatible compiler/wrapper or Cargo configuration for $UDEPS_TOOLCHAIN." \
      "Check RUSTC_WRAPPER, RUSTC_WORKSPACE_WRAPPER and Cargo config; wrappers must forward the selected nightly compiler and -Z flags."
  fi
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
  if ! reuse_stage; then npm run -s lint; fi

  step "TypeScript/Vite build"
  if ! reuse_stage; then npm run -s build; fi
}

run_frontend_final_checks() {
  run_frontend_fast_checks

  step "Frontend tests (uninstrumented)"
  run_isolated_pivan_root_tests npm test

  step "Dead code check (knip)"
  # Knip's Jiti config loader otherwise reads/writes generated transpilation
  # files inside the dependency input tree. Preserve explicit caller overrides;
  # those loaders are unsupported for reuse and still execute normally.
  if ! reuse_stage; then JITI_FS_CACHE="${JITI_FS_CACHE-false}" npx knip --production; fi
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
  step "Portable harness tests"
  # CLI ini override wins over PYTEST_ADDOPTS without modifying/evaluating it.
  # A stack dump is diagnostic only: pytest still owns the test result.
  local stack_seconds="${PIVAN_LOCAL_CI_STACK_SECONDS:-120}"
  if ! python3 - "$stack_seconds" <<'PY'
import math
import sys
try:
    seconds = float(sys.argv[1])
    valid = math.isfinite(seconds) and seconds > 0
except ValueError:
    valid = False
sys.exit(0 if valid else 1)
PY
  then
    echo "PIVAN_LOCAL_CI_STACK_SECONDS must be finite and positive (default 120)." >&2
    return 2
  fi
  local maxfail=1
  if [ "$diagnostic_all" = true ]; then maxfail=0; fi
  run_isolated_pivan_root_tests python3 -m pytest tools/pivan-harness/tests -q \
    --pivan-python-tier="$harness_python_tier" -o "faulthandler_timeout=$stack_seconds" --maxfail="$maxfail" \
    --durations=30 "${harness_worker_args[@]}"

  step "Native Web Inspector CLI contracts"
  run_isolated_pivan_root_tests python3 -m unittest scripts.tests.test_web_inspector_cli
  if [ "$(uname -s)" = "Darwin" ]; then
    xcrun clang -fobjc-arc -Wall -Wextra -Werror -fsyntax-only scripts/web_inspector/safari_ax.m
  fi

  run_harness_fast_checks
}

run_rust_fast_checks() {
  step "Rust format"
  npm run -s format:rust

  step "Rust backend guardrails"
  python3 scripts/check-rust-backend-guardrails.py
  python3 -m unittest scripts.tests.test_rust_backend_guardrails
}

# Compose with run_rust_fast_checks at dispatch so full:final can fail early
# without repeating guardrails when it reaches native builds/tests.
run_rust_final_only_checks() {
  step "Rust clippy"
  (
    cd src-tauri
    cargo clippy --workspace --all-targets -- \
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
    RUSTFLAGS="-D warnings -W unreachable-pub" cargo build --workspace
  )

  step "Rust tests"
  run_isolated_pivan_root_tests cargo test --workspace --manifest-path src-tauri/Cargo.toml -- --test-threads=1

  step "cargo-udeps"
  run_udeps_toolchain udeps --workspace --manifest-path src-tauri/Cargo.toml --all-targets
}

run_app_build() {
  step "Tauri app build (no raw DMG)"
  ./build-prod.sh --bundles app
}

decision_file=""
udeps_probe_dir=""
python_adapter_dir=""
cleanup_scratch() {
  local status=$?
  trap - EXIT HUP INT TERM
  local evidence_status=0
  evidence_event finish "$status" || evidence_status=$?
  if [ "$status" -eq 0 ] && [ "$evidence_status" -ne 0 ]; then status=$evidence_status; fi
  if [ -n "$decision_file" ]; then rm -f -- "$decision_file" || true; fi
  if [ -n "$udeps_probe_dir" ]; then rm -rf -- "$udeps_probe_dir" || true; fi
  if [ -n "$python_adapter_dir" ]; then rm -rf -- "$python_adapter_dir" || true; fi
  if [ -z "$timing_outcome" ]; then
    if [ "$status" -ne 0 ]; then timing_outcome=failed
    elif [ "$current_reused" = true ]; then timing_outcome=reused
    else timing_outcome=passed; fi
  fi
  report_stage_timing "$timing_outcome" "$status"
  printf 'Local CI timing: total elapsed=%ss outcome=%s status=%s\n' \
    "$((SECONDS - ci_started))" "$timing_outcome" "$status" >&2 || true
  exit "$status"
}
trap cleanup_scratch EXIT
# Signals must terminate, not clean scratch and then resume a successful profile.
trap 'timing_outcome=interrupted; exit 129' HUP
trap 'timing_outcome=interrupted; exit 130' INT
trap 'timing_outcome=interrupted; exit 143' TERM

# BSD mktemp requires trailing Xs; no JSON suffix or caller TMPDIR workaround.
if [ "$focused" = false ] && [ "$targeted" = false ] && ! decision_file="$(mktemp "${TMPDIR:-/tmp}/pivan-local-ci-decision.XXXXXX")"; then
  decision_file=""
  printf 'Unable to allocate local CI classification scratch under %s; check that the temporary directory exists and is writable.\n' "${TMPDIR:-/tmp}" >&2
  exit 1
fi

if [ -n "$local_ci_python" ]; then
  case "$local_ci_python" in
    /*) ;;
    *) echo "Managed Python must be an absolute executable path; repair Install Pivan.pkg: $local_ci_python" >&2; exit 1 ;;
  esac
  if [ ! -x "$local_ci_python" ] || [ -d "$local_ci_python" ]; then
    echo "Managed Python is unavailable; repair Install Pivan.pkg: $local_ci_python" >&2
    exit 1
  fi
  if ! "$local_ci_python" -I -c 'import sys; sys.exit(0)' >/dev/null; then
    echo "Managed Python is unusable; repair Install Pivan.pkg: $local_ci_python" >&2
    exit 1
  fi
  python_adapter_dir="$(mktemp -d "${TMPDIR:-/tmp}/pivan-local-ci-python.XXXXXX")" || exit 1
  # A wrapper preserves the venv prefix. POSIX sh must not reload fixture-owned
  # BASH_ENV hooks: those hooks may themselves invoke Python (recursive in Bash).
  local_ci_python_quoted="$(printf '%s' "$local_ci_python" | sed "s/'/'\\\\''/g")"
  printf '%s\n' '#!/bin/sh' "exec '$local_ci_python_quoted' \"\$@\"" >"$python_adapter_dir/python3"
  chmod 0755 "$python_adapter_dir/python3"
  export PATH="$python_adapter_dir:$PATH"
  printf 'Selected installer-managed Python: %s\n' "$local_ci_python"
fi

if [ "$focused" = true ]; then
  echo "Focused local validation only; not final pre-PR evidence."
  step "Focused command"
  run_isolated_pivan_root_tests "$@"
  exit "$?"
fi

if [ "$targeted" = true ]; then
  step "Targeted final selection/execution"
  run_isolated_pivan_root_tests python3 scripts/local_ci_targeted.py --task "$local_ci_task" --sync-from "$sync_from"
  exit "$?"
fi

step "Classification"
python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD --tier "$TIER" --json >"$decision_file"
print_decision_summary
evidence_event configure "$decision_file"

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

# Only profiles selecting portable pytest acquire its prerequisite. Fail before
# npm installation, project checks and even the more expensive nightly probe.
case "$profile:$TIER" in
  harness:final|full:final)
    step "Portable harness prerequisites"
    require_command python3
    require_python_module pytest
    require_harness_workers
    ;;
esac

# Only selected final stages acquire nightly/udeps requirements. Run these
# checks before npm ci, frontend/harness suites, or project Rust builds.
case "$profile:$TIER" in
  rust:final|full:final)
    run_rust_final_preflight
    ;;
esac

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
    run_rust_fast_checks
    run_rust_final_only_checks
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
    run_rust_fast_checks
    run_frontend_final_checks
    run_release_note_check
    run_harness_final_checks
    run_rust_final_only_checks
    run_app_build
    ;;
  *)
    echo "Unsupported local CI profile/tier: $profile/$TIER" >&2
    exit 2
    ;;
esac

if [ -z "$evidence_context" ] || [ "$TIER" != "final" ]; then
  printf '\n✅ Pivan %s local CI profile passed (%s)\n' "$TIER" "$profile"
fi
