#!/usr/bin/env bash
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-}
PROMPT=${2:-"Smoke test: reply with exactly 'pivan smoke ok' and do not edit files."}
WINDOW_OWNER=${PIVAN_SMOKE_WINDOW_OWNER:-Pivan}

cd "$ROOT_DIR"
if [ -n "$OUT" ]; then mkdir -p "$(dirname "$OUT")"; fi
scripts/dev_bridge.sh wait-health >/dev/null
scripts/dev_bridge.sh open-cockpit >/dev/null
scripts/dev_bridge.sh open-pi-session >/dev/null
sleep 3
scripts/dev_bridge.sh send-pi-input "$PROMPT" >/dev/null
sleep 8
# Capture via the production/native bridge path. Set PIVAN_CAPTURE_BRIDGE_PORT
# to the stable production bridge and PIVAN_SMOKE_WINDOW_OWNER to the target
# dev app label when smoking a dev build.
# Empty output delegates unique canonical task storage to the capture helper.
scripts/capture_app_window.sh "$OUT" "$WINDOW_OWNER"
