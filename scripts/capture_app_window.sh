#!/usr/bin/env bash
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-/tmp/repohub-gui-window.png}
OWNER=${2:-repohub-gui}

WINDOW_ID=$(swift "$ROOT_DIR/scripts/window_id.swift" "$OWNER")
sleep 0.4

if screencapture -x -l"$WINDOW_ID" "$OUT"; then
  echo "$OUT"
else
  echo "Failed to capture window $WINDOW_ID." >&2
  echo "macOS denied or failed window capture for the process running screencapture." >&2
  echo "If this script was run from a terminal/dev-agent smoke, grant Screen Recording to the terminal/agent process." >&2
  echo "If it was run by Pi RPC inside production RepoHub GUI, inspect the app identity before asking the operator to re-add permissions:" >&2
  echo "  scripts/prod_app_identity.sh" >&2
  echo "When diagnostics show the same stable installed path, bundle id, and TeamIdentifier as an already-allowed app, record the exact failure instead of repeatedly asking to re-enable RepoHub GUI." >&2
  exit 1
fi
