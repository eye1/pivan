#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

APP_BIN="src-tauri/target/release/bundle/macos/RepoHub GUI.app/Contents/MacOS/repohub-gui"
PORT="${REPOHUB_SMOKE_BRIDGE_PORT:-${REPOHUB_DEV_BRIDGE_PORT:-17654}}"
LOG="${REPOHUB_PROD_SMOKE_LOG:-/tmp/repohub-gui-prod-smoke.log}"

if [ ! -x "$APP_BIN" ]; then
  echo "Production app binary not found: $APP_BIN" >&2
  echo "Run ./build-prod.sh first." >&2
  exit 1
fi

# Launch the app binary directly so the smoke-bridge environment is inherited.
# LaunchServices `open` is convenient for normal use but is not reliable for env vars.
REPOHUB_SMOKE_BRIDGE=1 REPOHUB_SMOKE_BRIDGE_PORT="$PORT" nohup "$APP_BIN" > "$LOG" 2>&1 &
PID=$!

echo "Started RepoHub GUI production smoke bridge"
echo "pid=$PID"
echo "port=$PORT"
echo "log=$LOG"
echo "health=http://127.0.0.1:$PORT/health"
