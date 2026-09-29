#!/usr/bin/env bash
# Prepare or preflight a Pivan development checkout for validation/smoke.
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$ROOT_DIR"

CHECK_ONLY=0
RUST_SEED_CACHE=""

usage() {
  cat <<'USAGE'
Usage:
  scripts/prepare_dev_checkout.sh [--check] [--rust-seed-cache ABSOLUTE_PATH]

Prepare the current Pivan checkout for local validation and dev-app smoke.

Default behavior:
  - verifies Python, primary-root input, Node/npm and Rust tooling
  - runs npm ci only when local node_modules or required npm binaries are missing/stale
  - checks dev-smoke helper scripts and prints the standard smoke command sequence

Options:
  --check   preflight only; do not run npm ci or seed a Rust target
  --rust-seed-cache PATH   explicitly clone a compatible seed into an absent private target
  -h, --help

Run this from the Pivan checkout that will run validation or dev smoke. Ordinary preparation
only mutates ignored node_modules. Explicit --rust-seed-cache may also create src-tauri/target;
it never builds a seed, overwrites a target, or silently copies unsupported clone data.
This script does not create, register, move, or remove Git worktrees.

Python: PIVAN_HARNESS_PYTHON selects an absolute executable path to managed Python 3.12.x.
Without it, python3 in PATH must be Python 3.9 or newer (source contributor mode).
PIVAN_PRIMARY_REPO_PATH, when supplied, must be an absolute existing Git repository root.
Invalid selections fail before dependency preparation; this script never installs Python.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check)
      CHECK_ONLY=1
      ;;
    --rust-seed-cache)
      if [ $# -lt 2 ] || [ -z "$2" ]; then usage >&2; exit 2; fi
      RUST_SEED_CACHE="$2"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
  shift
done

info() { printf '==> %s\n' "$1"; }
warn() { printf 'WARN: %s\n' "$1" >&2; }
fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

need_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    fail "$1 is required but was not found in PATH"
  fi
}

info "Repo root: $ROOT_DIR"
. "$ROOT_DIR/scripts/python_runtime.sh"
pivan_select_python || exit $?
info "Python: $PYTHON ($PYTHON_VERSION)"

PRIMARY_REPO=${PIVAN_PRIMARY_REPO_PATH:-}
if [ "${PIVAN_PRIMARY_REPO_PATH+x}" = x ]; then
  PRIMARY_REQUIREMENT="PIVAN_PRIMARY_REPO_PATH must be an absolute existing Git repository root, not a repo name or subdirectory: $PRIMARY_REPO"
  case "$PRIMARY_REPO" in
    /*) ;;
    *) fail "$PRIMARY_REQUIREMENT" ;;
  esac
  [ -d "$PRIMARY_REPO" ] || fail "$PRIMARY_REQUIREMENT"
  PRIMARY_REPO=$(cd "$PRIMARY_REPO" && pwd -P) || fail "$PRIMARY_REQUIREMENT"
  need_command git
  # Do not let inherited Git routing turn a non-repository path into a valid root.
  if ! GIT_ROOT=$(unset GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR; git -C "$PRIMARY_REPO" rev-parse --show-toplevel 2>/dev/null); then
    fail "$PRIMARY_REQUIREMENT"
  fi
  GIT_ROOT=$(cd "$GIT_ROOT" && pwd -P) || fail "$PRIMARY_REQUIREMENT"
  [ "$PRIMARY_REPO" = "$GIT_ROOT" ] || fail "$PRIMARY_REQUIREMENT"
else
  REPOSITORY_PATH_RESOLVER="$ROOT_DIR/tools/pivan-harness/runtime/repository_paths.py"
  PRIMARY_REPO=$("$PYTHON" -B "$REPOSITORY_PATH_RESOLVER" resolve --repo pivan) || fail "could not resolve the primary repository with $PYTHON"
  # Contributors may have no canonical primary clone; retain that supported case.
  if [ -d "$PRIMARY_REPO" ]; then
    PRIMARY_REPO=$(cd "$PRIMARY_REPO" && pwd -P)
  fi
fi
if [ -n "$PRIMARY_REPO" ]; then
  if [ "$ROOT_DIR" = "$PRIMARY_REPO" ]; then
    warn "running in the primary checkout; prefer a task-scoped worktree for source changes"
  else
    info "Non-primary development checkout detected (primary: $PRIMARY_REPO)"
  fi
fi

[ -f package.json ] || fail "package.json not found; run from the Pivan repo root"
[ -f package-lock.json ] || fail "package-lock.json not found; npm ci cannot be validated"
[ -f src-tauri/Cargo.toml ] || fail "src-tauri/Cargo.toml not found; Rust backend cannot be validated"

if [ -n "$RUST_SEED_CACHE" ]; then
  SEED_OPERATION=seed
  if [ "$CHECK_ONLY" -eq 1 ]; then SEED_OPERATION=check; fi
  if "$PYTHON" -B "$ROOT_DIR/scripts/rust_worktree_cache.py" "$SEED_OPERATION" \
      --checkout "$ROOT_DIR" --cache-root "$RUST_SEED_CACHE"; then
    :
  else
    SEED_STATUS=$?
    # An explicit unsupported/missing/incompatible cache is a safe cold miss.
    # Malformed input, integrity failures and existing targets are not success.
    if [ "$SEED_STATUS" -ne 3 ]; then exit "$SEED_STATUS"; fi
  fi
fi

info "Checking Node/npm tooling"
need_command node
need_command npm
NODE_VERSION=$(node -p "process.versions.node" 2>/dev/null || echo "unknown")
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo "0")
NPM_VERSION=$(npm --version 2>/dev/null || echo "unknown")
printf 'node %s, npm %s\n' "$NODE_VERSION" "$NPM_VERSION"
if [ "$NODE_MAJOR" != "22" ]; then
  warn "CI uses Node 22; consider switching to Node 22 before debugging validation drift"
fi

missing_npm_deps=0
if [ ! -d node_modules ]; then
  missing_npm_deps=1
elif [ package.json -nt node_modules ] || [ package-lock.json -nt node_modules ]; then
  missing_npm_deps=1
else
  for bin in prettier vitest vite tsc tauri; do
    if [ ! -x "node_modules/.bin/$bin" ]; then
      missing_npm_deps=1
    fi
  done
fi

if [ "$missing_npm_deps" -eq 1 ]; then
  if [ "$CHECK_ONLY" -eq 1 ]; then
    fail "npm dependencies are missing or stale in this checkout; run scripts/prepare_dev_checkout.sh"
  fi
  info "Installing npm dependencies with npm ci --no-audit --no-fund"
  npm ci --no-audit --no-fund
else
  info "npm dependencies look ready"
fi

for bin in prettier vitest vite tsc tauri; do
  [ -x "node_modules/.bin/$bin" ] || fail "node_modules/.bin/$bin is missing after dependency preparation"
done

info "Checking Rust tooling"
if [ -d "$HOME/.cargo/bin" ]; then
  PATH="$PATH:$HOME/.cargo/bin"
  export PATH
fi
need_command cargo
cargo --version
if ! cargo fmt --version >/dev/null 2>&1; then
  fail "cargo fmt/rustfmt is required for npm run format:rust"
fi
if ! cargo clippy --version >/dev/null 2>&1; then
  fail "cargo clippy is required for CI-equivalent Rust guardrails"
fi
if [ "$CHECK_ONLY" -eq 1 ]; then
  cargo metadata --locked --manifest-path src-tauri/Cargo.toml --format-version=1 --no-deps >/dev/null
else
  cargo metadata --manifest-path src-tauri/Cargo.toml --format-version=1 --no-deps >/dev/null
fi

info "Checking dev-smoke helpers"
for script in launch-dev.sh scripts/dev_bridge.sh scripts/smoke_pi_bridge.sh scripts/capture_app_window.sh; do
  [ -x "$script" ] || fail "$script must exist and be executable"
done
if ! grep -q 'wait-health' scripts/dev_bridge.sh; then
  fail "scripts/dev_bridge.sh must provide wait-health before dev smoke"
fi

if [ -z "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  warn "PIVAN_WORKSPACE_ROOT is not set; set it to your local Pivan workspace checkout before dev smoke if workspace discovery is ambiguous"
fi

cat <<'READY'

Ready for validation. Common commands:
  npm run -s format && npm run -s lint && npm run -s build
  npm run -s test:coverage
  npx knip --production
  python3 scripts/check-rust-backend-guardrails.py
  cargo test --manifest-path src-tauri/Cargo.toml

Dev-app smoke pattern for isolated task worktrees:
  PIVAN_DEV_INSTANCE_ID=t199 PIVAN_DEV_PORT=15299 PIVAN_DEV_BRIDGE_PORT=18299 \
    PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
  PIVAN_DEV_BRIDGE_PORT=18299 scripts/dev_bridge.sh wait-health 60000
  PIVAN_DEV_BRIDGE_PORT=18299 scripts/dev_bridge.sh open-cockpit
  PIVAN_DEV_BRIDGE_PORT=18299 scripts/dev_bridge.sh open-pi-session

Use the actual bridge port printed by launch-dev.sh if you do not set one explicitly.
READY
