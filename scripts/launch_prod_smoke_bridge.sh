#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

APP_NAME="Pivan.app"
INSTALLED_APP="${PIVAN_PROD_APP_PATH:-$HOME/Applications/$APP_NAME}"
TARGET_APP="src-tauri/target/release/bundle/macos/$APP_NAME"
PORT="${PIVAN_SMOKE_BRIDGE_PORT:-17654}"
LOG="${PIVAN_PROD_SMOKE_LOG:-/tmp/pivan-prod-smoke.log}"
DRY_RUN="${PIVAN_DRY_RUN:-0}"

find_harness_root() {
  current="$1"
  while [ "$current" != "/" ]; do
    if [ -d "$current/epics" ] && [ -f "$current/README.md" ] && [ -d "$current/scripts" ] && [ -f "$current/AGENTS.md" ] && { [ -d "$current/scripts/agent" ] || [ -d "$current/.agents/commands" ] || [ -f "$current/scripts/rh-checklist.py" ]; }; then
      printf '%s\n' "$current"
      return 0
    fi
    current=$(dirname "$current")
  done
  return 1
}

if [ -z "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  if PIVAN_WORKSPACE_ROOT=$(find_harness_root "$(pwd -P)"); then
    export PIVAN_WORKSPACE_ROOT
  else
    echo "PIVAN_WORKSPACE_ROOT is not set and the harness root could not be inferred; export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace" >&2
    exit 1
  fi
fi

app_binary_for() {
  app_path="$1"
  executable=""
  if [ -f "$app_path/Contents/Info.plist" ]; then
    executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app_path/Contents/Info.plist" 2>/dev/null || true)
  fi
  if [ -z "$executable" ]; then
    executable="Pivan"
  fi
  printf '%s/Contents/MacOS/%s\n' "$app_path" "$executable"
}

APP_BIN=""
APP_PATH=""
APP_LABEL=""
INSTALLED_BIN=$(app_binary_for "$INSTALLED_APP")
TARGET_BIN=$(app_binary_for "$TARGET_APP")
if [ -x "$INSTALLED_BIN" ]; then
  APP_BIN="$INSTALLED_BIN"
  APP_PATH="$INSTALLED_APP"
  APP_LABEL="installed stable path"
elif [ -x "$TARGET_BIN" ]; then
  APP_BIN="$TARGET_BIN"
  APP_PATH="$TARGET_APP"
  APP_LABEL="target bundle fallback"
else
  echo "Production app binary not found." >&2
  echo "Checked:" >&2
  echo "  $INSTALLED_BIN" >&2
  echo "  $TARGET_BIN" >&2
  echo "Run ./install-prod.sh for the stable production bridge path, or ./build-prod.sh for target fallback." >&2
  exit 1
fi

if [ "$APP_LABEL" != "installed stable path" ]; then
  echo "⚠️  Stable installed app not found: $INSTALLED_APP" >&2
  echo "   Production bridge smoke will use target fallback; prefer ./install-prod.sh for the stable app path." >&2
  echo "   Preferred setup: ./install-prod.sh" >&2
fi

if [ -x "scripts/prod_app_identity.sh" ]; then
  scripts/prod_app_identity.sh --app "$APP_PATH" --no-processes || true
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "Dry run: Pivan production smoke bridge"
  echo "port=$PORT"
  echo "log=$LOG"
  echo "app=$APP_BIN"
  echo "app_bundle=$APP_PATH"
  echo "mode=$APP_LABEL"
  echo "harness_root=$PIVAN_WORKSPACE_ROOT"
  echo "command=PIVAN_WORKSPACE_ROOT=$PIVAN_WORKSPACE_ROOT PIVAN_SMOKE_BRIDGE=1 PIVAN_SMOKE_BRIDGE_PORT=$PORT nohup $APP_BIN > $LOG 2>&1 &"
  echo "health=http://127.0.0.1:$PORT/health"
  exit 0
fi

# Launch the app binary directly so the smoke-bridge environment is inherited.
# LaunchServices `open` is not reliable for bridge/capture environment or screenshot smoke.
PIVAN_WORKSPACE_ROOT="$PIVAN_WORKSPACE_ROOT" PIVAN_SMOKE_BRIDGE=1 PIVAN_SMOKE_BRIDGE_PORT="$PORT" nohup "$APP_BIN" > "$LOG" 2>&1 &
PID=$!

echo "Started Pivan production smoke bridge"
echo "pid=$PID"
echo "port=$PORT"
echo "log=$LOG"
echo "app=$APP_BIN"
echo "app_bundle=$APP_PATH"
echo "mode=$APP_LABEL"
echo "harness_root=$PIVAN_WORKSPACE_ROOT"
echo "health=http://127.0.0.1:$PORT/health"
