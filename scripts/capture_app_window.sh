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
  echo "macOS may require Screen Recording permission for the terminal/agent process." >&2
  exit 1
fi
