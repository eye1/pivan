#!/usr/bin/env bash
# Compatibility entry point; normal callers use pivan-harness pr-smoke-assets.
set -eu
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
exec /bin/bash "$SCRIPT_DIR/../tools/pivan-harness/runtime/agent/pr-smoke-assets.sh" "$@"
