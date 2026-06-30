#!/usr/bin/env bash
# Prepare or preflight a RepoHub task-scoped worktree for validation/smoke.
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$ROOT_DIR"

CHECK_ONLY=0

usage() {
  cat <<'USAGE'
Usage:
  scripts/prepare_worktree.sh [--check]

Prepare the current RepoHub checkout/worktree for local validation and dev-app smoke.

Default behavior:
  - verifies Node/npm and Rust tooling
  - runs npm ci only when local node_modules or required npm binaries are missing/stale
  - checks dev-smoke helper scripts and prints the standard smoke command sequence

Options:
  --check   preflight only; do not run npm ci when dependencies are missing
  -h, --help

Run this from each task-scoped feature worktree before validation. The script only mutates
this checkout's ignored node_modules directory; it does not touch the primary checkout unless
that is the checkout you run it from.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check)
      CHECK_ONLY=1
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
PRIMARY_REPO=${REPOHUB_PRIMARY_REPO_PATH:-}
if [ -z "$PRIMARY_REPO" ] && [ -n "${KM_REPO_TASKS_ROOT:-}" ]; then
  PRIMARY_REPO="$KM_REPO_TASKS_ROOT/repos/repohub-gui"
fi
if [ -n "$PRIMARY_REPO" ]; then
  if [ "$ROOT_DIR" = "$PRIMARY_REPO" ]; then
    warn "running in the primary checkout; prefer a task-scoped worktree for source changes"
  else
    info "Task/worktree checkout detected (primary: $PRIMARY_REPO)"
  fi
else
  warn "KM_REPO_TASKS_ROOT is not set; primary checkout path cannot be inferred"
fi

[ -f package.json ] || fail "package.json not found; run from the RepoHub repo root"
[ -f package-lock.json ] || fail "package-lock.json not found; npm ci cannot be validated"
[ -f src-tauri/Cargo.toml ] || fail "src-tauri/Cargo.toml not found; Rust backend cannot be validated"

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
    fail "npm dependencies are missing or stale in this worktree; run scripts/prepare_worktree.sh"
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
cargo metadata --manifest-path src-tauri/Cargo.toml --format-version=1 --no-deps >/dev/null

info "Checking dev-smoke helpers"
for script in launch-dev.sh scripts/dev_bridge.sh scripts/smoke_pi_bridge.sh scripts/capture_app_window.sh; do
  [ -x "$script" ] || fail "$script must exist and be executable"
done
if ! grep -q 'wait-health' scripts/dev_bridge.sh; then
  fail "scripts/dev_bridge.sh must provide wait-health before dev smoke"
fi

if [ -z "${KM_REPO_TASKS_ROOT:-}" ]; then
  warn "KM_REPO_TASKS_ROOT is not set; set it to your local km-repo-tasks checkout before dev smoke if workspace discovery is ambiguous"
fi

cat <<'READY'

Ready for validation. Common commands:
  npm run -s format && npm run -s lint && npm run -s build
  npm run -s test:coverage
  npx knip --production
  python3 scripts/check-rust-backend-guardrails.py
  cargo test --manifest-path src-tauri/Cargo.toml

Dev-app smoke pattern for isolated task worktrees:
  REPOHUB_DEV_INSTANCE_ID=t199 REPOHUB_DEV_PORT=15299 REPOHUB_DEV_BRIDGE_PORT=18299 \
    KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks ./launch-dev.sh
  REPOHUB_DEV_BRIDGE_PORT=18299 scripts/dev_bridge.sh wait-health 60000
  REPOHUB_DEV_BRIDGE_PORT=18299 scripts/dev_bridge.sh open-cockpit
  REPOHUB_DEV_BRIDGE_PORT=18299 scripts/dev_bridge.sh open-pi-session

Use the actual bridge port printed by launch-dev.sh if you do not set one explicitly.
READY
