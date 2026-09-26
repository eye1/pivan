#!/bin/bash
# Prepare the pinned Pi CLI package tree that Tauri bundles as an app resource.
# Runtime uses external node to execute the bundled CLI and does not require npm.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd -P)"
BUNDLE_DIR="$REPO_ROOT/src-tauri/bundled-pi-cli"
PACKAGE_JSON="$BUNDLE_DIR/package.json"
PACKAGE_LOCK="$BUNDLE_DIR/package-lock.json"
CLI_ENTRY="$BUNDLE_DIR/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
EXPECTED_VERSION="0.87.1"

if [ ! -f "$PACKAGE_JSON" ]; then
  echo "Bundled Pi package.json missing: $PACKAGE_JSON" >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required at build time to prepare bundled Pi CLI resources." >&2
  echo "Pivan does not require npm at runtime for GUI RPC sessions." >&2
  exit 1
fi

needs_install=0
if [ ! -f "$PACKAGE_LOCK" ] || [ ! -f "$CLI_ENTRY" ]; then
  needs_install=1
else
  actual_version="$(node "$CLI_ENTRY" --version 2>/dev/null | head -n 1 || true)"
  if [ "$actual_version" != "$EXPECTED_VERSION" ]; then
    needs_install=1
  fi
fi

if [ "$needs_install" -eq 1 ]; then
  echo "Preparing bundled Pi CLI $EXPECTED_VERSION in $BUNDLE_DIR"
  (
    # npm must see one physical package identity, not a logical checkout alias.
    cd -P "$BUNDLE_DIR"
    if [ -f "$PACKAGE_LOCK" ]; then
      # Consume the pinned graph without rewriting tracked inputs.
      npm ci --prefix "$PWD" --omit=dev --no-audit --no-fund
    else
      npm install --prefix "$PWD" --omit=dev --no-audit --no-fund
    fi
  )
else
  echo "Bundled Pi CLI $EXPECTED_VERSION already prepared at $CLI_ENTRY"
fi

if [ ! -f "$CLI_ENTRY" ]; then
  echo "Bundled Pi CLI entrypoint missing after install: $CLI_ENTRY" >&2
  exit 1
fi

actual_version="$(node "$CLI_ENTRY" --version 2>/dev/null | head -n 1 || true)"
if [ "$actual_version" != "$EXPECTED_VERSION" ]; then
  echo "Bundled Pi CLI version mismatch: expected $EXPECTED_VERSION, got ${actual_version:-unavailable}" >&2
  exit 1
fi

echo "Bundled Pi CLI ready: $actual_version"
