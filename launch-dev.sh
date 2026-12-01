#!/bin/bash
set -e
cd "$(dirname "$0")"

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

REPO_ROOT=$(pwd -P)
if [ -z "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  if PIVAN_WORKSPACE_ROOT=$(find_harness_root "$REPO_ROOT"); then
    export PIVAN_WORKSPACE_ROOT
  else
    echo "PIVAN_WORKSPACE_ROOT is not set and the harness root could not be inferred; export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace" >&2
    exit 1
  fi
fi

if [ -d "$HOME/.cargo/bin" ]; then
  export PATH="$PATH:$HOME/.cargo/bin"
fi

. "$REPO_ROOT/scripts/python_runtime.sh"
pivan_select_python || exit $?
. "$REPO_ROOT/scripts/cargo_worktree.sh"
pivan_cargo_admit "$PYTHON" "$REPO_ROOT" || exit $?
REPOSITORY_PATH_RESOLVER="$REPO_ROOT/tools/pivan-harness/runtime/repository_paths.py"
PRIMARY_REPO=${PIVAN_PRIMARY_REPO_PATH:-$("$PYTHON" "$REPOSITORY_PATH_RESOLVER" resolve --repo pivan)}

if [ -z "${PIVAN_DEV_INSTANCE_ID:-}" ]; then
  HASH=$(printf "%s" "$REPO_ROOT" | cksum | awk '{print $1}')
  PIVAN_DEV_INSTANCE_ID="wt${HASH}"
else
  PIVAN_DEV_INSTANCE_ID=$(printf "%s" "$PIVAN_DEV_INSTANCE_ID" | tr -cd '[:alnum:]')
  if [ -z "$PIVAN_DEV_INSTANCE_ID" ]; then
    PIVAN_DEV_INSTANCE_ID="custom"
  fi
  HASH=$(printf "%s" "$PIVAN_DEV_INSTANCE_ID" | cksum | awk '{print $1}')
fi
export PIVAN_DEV_INSTANCE_ID

if [ -z "${PIVAN_DEV_PORT:-}" ]; then
  if [ "$REPO_ROOT" = "$PRIMARY_REPO" ]; then
    PIVAN_DEV_PORT=1420
  else
    PIVAN_DEV_PORT=$((15000 + (HASH % 1000)))
  fi
  export PIVAN_DEV_PORT
fi

if [ -z "${PIVAN_DEV_HMR_PORT:-}" ]; then
  PIVAN_DEV_HMR_PORT=$((PIVAN_DEV_PORT + 1))
  export PIVAN_DEV_HMR_PORT
fi

if [ -z "${PIVAN_DEV_BRIDGE_PORT:-}" ]; then
  if [ "$REPO_ROOT" = "$PRIMARY_REPO" ]; then
    PIVAN_DEV_BRIDGE_PORT=17654
  else
    PIVAN_DEV_BRIDGE_PORT=$((18000 + (HASH % 1000)))
  fi
  export PIVAN_DEV_BRIDGE_PORT
fi

if [ -z "${PIVAN_STATE_LOG_DIR:-}" ]; then
  PIVAN_STATE_LOG_DIR="$REPO_ROOT/.pivan-state-log/$PIVAN_DEV_INSTANCE_ID"
  export PIVAN_STATE_LOG_DIR
fi

# Opt-in presentation for an owned disposable smoke window. Startup properties
# need no frontend show/focus capability and never alter production configuration.
PRESENTATION_CONFIG=""
case "${PIVAN_DEV_PRESENT_WINDOW:-0}" in
  0) ;;
  1) PRESENTATION_CONFIG='"visible": true, "focus": true, "backgroundThrottling": "disabled",' ;;
  *) echo "PIVAN_DEV_PRESENT_WINDOW must be 0 or 1" >&2; exit 2 ;;
esac

# Demo mode (T1896) is admitted only by the disposable launcher's --demo, which
# composes the mock and marks the workspace; never from an ambient variable.
if [ -n "${VITE_PIVAN_DEMO:-}" ] && { [ "$VITE_PIVAN_DEMO" != 1 ] || [ ! -f "${PIVAN_DEMO_MOCK_FILE:-}" ]; }; then
  echo "VITE_PIVAN_DEMO is set outside a demo launch; use scripts/launch_dev_smoke.sh demo-open" >&2
  exit 2
fi

CONFIG_FILE="${TMPDIR:-/tmp}/pivan-tauri-dev-${PIVAN_DEV_INSTANCE_ID}.json"
LOG_FILE="${TMPDIR:-/tmp}/pivan-dev-${PIVAN_DEV_INSTANCE_ID}.log"
APP_LABEL="Pivan Dev ${PIVAN_DEV_INSTANCE_ID}"
APP_ID="com.pivan.app.dev.${PIVAN_DEV_INSTANCE_ID}"

cat > "$CONFIG_FILE" <<EOF
{
  "productName": "$APP_LABEL",
  "identifier": "$APP_ID",
  "build": {
    "beforeDevCommand": "PIVAN_DEV_PORT=$PIVAN_DEV_PORT PIVAN_DEV_HMR_PORT=$PIVAN_DEV_HMR_PORT npm run dev",
    "devUrl": "http://pivan.localhost:$PIVAN_DEV_PORT"
  },
  "app": {
    "windows": [
      {
        "label": "main",
        "title": "$APP_LABEL",
        "width": 1440,
        "height": 920,
        "minWidth": 1080,
        "minHeight": 720,
        "titleBarStyle": "Overlay",
        "hiddenTitle": true,
        "devtools": false,
        $PRESENTATION_CONFIG
        "url": "http://pivan.localhost:$PIVAN_DEV_PORT"
      }
    ]
  }
}
EOF

# The isolated beforeDevCommand replaces tauri.conf.json's preparation chain.
# Prepare before detaching so a failed prerequisite reaches the caller unchanged.
npm run bundled-pi:prepare

# Disposable smoke supervision owns the process group, logs and readiness gate.
# The ordinary invocation below deliberately retains its detached behavior.
if [ "${1:-}" = "--foreground" ]; then
  exec npx tauri dev --config "$CONFIG_FILE"
fi

PIVAN_WORKSPACE_ROOT="$PIVAN_WORKSPACE_ROOT" \
PIVAN_DEV_BRIDGE_PORT="$PIVAN_DEV_BRIDGE_PORT" \
PIVAN_STATE_LOG_DIR="$PIVAN_STATE_LOG_DIR" \
nohup npx tauri dev --config "$CONFIG_FILE" > "$LOG_FILE" 2>&1 &

cat <<EOF
🚀 Pivan launching...
📁 Harness root: $PIVAN_WORKSPACE_ROOT
🧩 Instance: $PIVAN_DEV_INSTANCE_ID
🌐 Vite / WebView: http://pivan.localhost:$PIVAN_DEV_PORT
🌉 Bridge: http://127.0.0.1:$PIVAN_DEV_BRIDGE_PORT
🪵 State log dir: $PIVAN_STATE_LOG_DIR
⚙️  Tauri config override: $CONFIG_FILE
📖 Logs: tail -f $LOG_FILE
⚠️  To stop this dev instance: pkill -f "$CONFIG_FILE"
EOF
