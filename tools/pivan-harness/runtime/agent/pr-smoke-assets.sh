#!/usr/bin/env bash
# Compatibility name: local evidence only; no Git assets, commits or uploads.
set -eu
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SOURCE=$(git rev-parse --show-toplevel)
exec "${PIVAN_HARNESS_PYTHON:-python3}" "$SCRIPT_DIR/rh-pr-smoke-assets.py" --source-worktree "$SOURCE" "$@"
