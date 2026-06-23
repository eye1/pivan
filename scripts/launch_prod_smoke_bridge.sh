#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

APP_NAME="RepoHub GUI.app"
INSTALLED_APP="${REPOHUB_PROD_APP_PATH:-$HOME/Applications/$APP_NAME}"
TARGET_APP="src-tauri/target/release/bundle/macos/$APP_NAME"
PORT="${REPOHUB_SMOKE_BRIDGE_PORT:-17654}"
LOG="${REPOHUB_PROD_SMOKE_LOG:-/tmp/repohub-gui-prod-smoke.log}"
DRY_RUN="${REPOHUB_DRY_RUN:-0}"

find_harness_root() {
  current="$1"
  while [ "$current" != "/" ]; do
    if [ -d "$current/epics" ] && [ -f "$current/README.md" ] && [ -d "$current/scripts" ] && { [ -f "$current/AGENTS.md" ] || [ -f "$current/CLAUDE.md" ]; } && { [ -d "$current/scripts/agent" ] || [ -d "$current/.claude/commands" ] || [ -f "$current/scripts/rh-checklist.py" ]; }; then
      printf '%s\n' "$current"
      return 0
    fi
    current=$(dirname "$current")
  done
  return 1
}

if [ -z "${KM_REPO_TASKS_ROOT:-}" ]; then
  if KM_REPO_TASKS_ROOT=$(find_harness_root "$(pwd -P)"); then
    export KM_REPO_TASKS_ROOT
  else
    echo "KM_REPO_TASKS_ROOT is not set and the harness root could not be inferred; export KM_REPO_TASKS_ROOT=/path/to/km-repo-tasks" >&2
    exit 1
  fi
fi

APP_BIN=""
APP_PATH=""
APP_LABEL=""
if [ -x "$INSTALLED_APP/Contents/MacOS/repohub-gui" ]; then
  APP_BIN="$INSTALLED_APP/Contents/MacOS/repohub-gui"
  APP_PATH="$INSTALLED_APP"
  APP_LABEL="installed stable path"
elif [ -x "$TARGET_APP/Contents/MacOS/repohub-gui" ]; then
  APP_BIN="$TARGET_APP/Contents/MacOS/repohub-gui"
  APP_PATH="$TARGET_APP"
  APP_LABEL="target bundle fallback"
else
  echo "Production app binary not found." >&2
  echo "Checked:" >&2
  echo "  $INSTALLED_APP/Contents/MacOS/repohub-gui" >&2
  echo "  $TARGET_APP/Contents/MacOS/repohub-gui" >&2
  echo "Run ./install-prod.sh for stable Screen Recording permissions, or ./build-prod.sh for target fallback." >&2
  exit 1
fi

if [ "$APP_LABEL" != "installed stable path" ]; then
  echo "⚠️  Stable installed app not found: $INSTALLED_APP" >&2
  echo "   Production bridge smoke will use target fallback; Screen Recording/TCC identity may be less durable." >&2
  echo "   Preferred setup: ./install-prod.sh" >&2
fi

if [ -x "scripts/prod_app_identity.sh" ]; then
  scripts/prod_app_identity.sh --app "$APP_PATH" --no-processes || true
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "Dry run: RepoHub production smoke bridge"
  echo "port=$PORT"
  echo "log=$LOG"
  echo "app=$APP_BIN"
  echo "app_bundle=$APP_PATH"
  echo "mode=$APP_LABEL"
  echo "harness_root=$KM_REPO_TASKS_ROOT"
  echo "command=KM_REPO_TASKS_ROOT=$KM_REPO_TASKS_ROOT REPOHUB_SMOKE_BRIDGE=1 REPOHUB_SMOKE_BRIDGE_PORT=$PORT nohup $APP_BIN > $LOG 2>&1 &"
  echo "health=http://127.0.0.1:$PORT/health"
  exit 0
fi

# Launch the app binary directly so the smoke-bridge environment is inherited.
# LaunchServices `open` is not reliable for bridge/capture environment or screenshot smoke.
KM_REPO_TASKS_ROOT="$KM_REPO_TASKS_ROOT" REPOHUB_SMOKE_BRIDGE=1 REPOHUB_SMOKE_BRIDGE_PORT="$PORT" nohup "$APP_BIN" > "$LOG" 2>&1 &
PID=$!

echo "Started RepoHub production smoke bridge"
echo "pid=$PID"
echo "port=$PORT"
echo "log=$LOG"
echo "app=$APP_BIN"
echo "app_bundle=$APP_PATH"
echo "mode=$APP_LABEL"
echo "harness_root=$KM_REPO_TASKS_ROOT"
echo "health=http://127.0.0.1:$PORT/health"
