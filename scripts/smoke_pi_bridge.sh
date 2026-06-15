#!/usr/bin/env bash
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
TIMESTAMP=$(date '+%Y%m%d-%H%M%S')
OUT=${1:-tmp/screenshots/repohub-gui-smoke-$TIMESTAMP.png}
PROMPT=${2:-"Smoke test: reply with exactly 'repohub gui smoke ok' and do not edit files."}
WINDOW_OWNER=${REPOHUB_SMOKE_WINDOW_OWNER:-RepoHub GUI}

cd "$ROOT_DIR"
mkdir -p "$(dirname "$OUT")"
scripts/dev_bridge.sh wait-health >/dev/null
scripts/dev_bridge.sh open-cockpit >/dev/null
scripts/dev_bridge.sh open-pi-session >/dev/null
sleep 3
scripts/dev_bridge.sh send-pi-input "$PROMPT" >/dev/null
sleep 8
# Capture via the production/native bridge path. Set REPOHUB_CAPTURE_BRIDGE_PORT
# to the stable production bridge and REPOHUB_SMOKE_WINDOW_OWNER to the target
# dev app label when smoking a dev build.
scripts/capture_app_window.sh "$OUT" "$WINDOW_OWNER"
echo "$OUT"
