#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
. "./scripts/python_runtime.sh"

APP_NAME="Pivan.app"
HOST_HOME="$HOME"
INSTALLED_APP="${PIVAN_PROD_APP_PATH:-$HOST_HOME/Applications/$APP_NAME}"
TARGET_APP="src-tauri/target/release/bundle/macos/$APP_NAME"
PORT="${PIVAN_SMOKE_BRIDGE_PORT:-17654}"
LOG="${PIVAN_PROD_SMOKE_LOG:-/tmp/pivan-prod-smoke.log}"
DRY_RUN="${PIVAN_DRY_RUN:-0}"
DEFAULT_REPOSITORIES_ROOT="${PIVAN_REPOSITORIES_ROOT:-$HOST_HOME/Library/Application Support/com.pivan.app/repositories}"

is_harness_root() {
  candidate="$1"
  [ -d "$candidate/epics" ] && \
    [ -f "$candidate/README.md" ] && \
    [ -f "$candidate/AGENTS.md" ] && \
    [ -d "$candidate/.agents/skills" ]
}

find_harness_root() {
  current="$1"
  while [ "$current" != "/" ]; do
    if is_harness_root "$current"; then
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
    echo "PIVAN_WORKSPACE_ROOT is not set and the harness root could not be inferred; export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace for smoke seeding" >&2
    exit 1
  fi
fi

if ! is_harness_root "$PIVAN_WORKSPACE_ROOT"; then
  echo "PIVAN_WORKSPACE_ROOT does not look like a compatible Pivan workspace: $PIVAN_WORKSPACE_ROOT" >&2
  exit 1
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

smoke_home_for_run() {
  if [ -n "${PIVAN_PROD_SMOKE_HOME:-}" ]; then
    mkdir -p "$PIVAN_PROD_SMOKE_HOME"
    printf '%s\n' "$PIVAN_PROD_SMOKE_HOME"
  else
    mktemp -d "${TMPDIR:-/tmp}/pivan-prod-smoke-home.XXXXXX"
  fi
}

seed_workspace_selection() {
  smoke_home="$1"
  workspace_root="$2"
  pivan_python - "$smoke_home" "$workspace_root" <<'PY'
import json
import sys
from pathlib import Path

home = Path(sys.argv[1])
workspace_root = sys.argv[2]
state_dir = home / "Library" / "Application Support" / "com.pivan.app"
state_dir.mkdir(parents=True, exist_ok=True)
(state_dir / "workspace.json").write_text(
    json.dumps({"workspaceRoot": workspace_root}, ensure_ascii=False) + "\n",
    encoding="utf-8",
)
print(state_dir / "workspace.json")
PY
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
  if [ -n "${PIVAN_PROD_SMOKE_HOME:-}" ]; then
    SMOKE_HOME="$PIVAN_PROD_SMOKE_HOME"
  else
    SMOKE_HOME="<temporary smoke HOME>"
  fi
  echo "Dry run: Pivan production smoke bridge"
  echo "port=$PORT"
  echo "log=$LOG"
  echo "app=$APP_BIN"
  echo "app_bundle=$APP_PATH"
  echo "mode=$APP_LABEL"
  echo "workspace_root=$PIVAN_WORKSPACE_ROOT"
  echo "smoke_home=$SMOKE_HOME"
  echo "repositories_root=$DEFAULT_REPOSITORIES_ROOT"
  echo "selection_seed=$SMOKE_HOME/Library/Application Support/com.pivan.app/workspace.json"
  echo "command=HOME=$SMOKE_HOME PIVAN_REPOSITORIES_ROOT=$DEFAULT_REPOSITORIES_ROOT PIVAN_SMOKE_BRIDGE=1 PIVAN_SMOKE_BRIDGE_PORT=$PORT nohup $APP_BIN > $LOG 2>&1 &"
  echo "health=http://127.0.0.1:$PORT/health"
  exit 0
fi

SMOKE_HOME=$(smoke_home_for_run)
SELECTION_STATE=$(seed_workspace_selection "$SMOKE_HOME" "$PIVAN_WORKSPACE_ROOT")

# Launch the app binary directly so the smoke-bridge environment is inherited.
# Release builds ignore PIVAN_WORKSPACE_ROOT for workspace selection; production
# smoke seeds the same persisted selection file that startup setup writes, under
# an isolated HOME so the operator's normal app state is not changed.
HOME="$SMOKE_HOME" \
PIVAN_REPOSITORIES_ROOT="$DEFAULT_REPOSITORIES_ROOT" \
PIVAN_SMOKE_BRIDGE=1 \
PIVAN_SMOKE_BRIDGE_PORT="$PORT" \
nohup "$APP_BIN" > "$LOG" 2>&1 &
PID=$!

echo "Started Pivan production smoke bridge"
echo "pid=$PID"
echo "port=$PORT"
echo "log=$LOG"
echo "app=$APP_BIN"
echo "app_bundle=$APP_PATH"
echo "mode=$APP_LABEL"
echo "workspace_root=$PIVAN_WORKSPACE_ROOT"
echo "smoke_home=$SMOKE_HOME"
echo "selection_state=$SELECTION_STATE"
echo "repositories_root=$DEFAULT_REPOSITORIES_ROOT"
echo "health=http://127.0.0.1:$PORT/health"
