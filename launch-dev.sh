#!/bin/bash
set -e
cd "$(dirname "$0")"

if [ -z "${KM_REPO_TASKS_ROOT:-}" ]; then
  export KM_REPO_TASKS_ROOT="$HOME/IdeaProjects/km-repo-tasks"
fi

export PATH="$PATH:/Users/eyeone/.cargo/bin"

REPO_ROOT=$(pwd -P)
PRIMARY_REPO="$HOME/IdeaProjects/km-repo-tasks/repos/repohub-gui"

if [ -z "${REPOHUB_DEV_INSTANCE_ID:-}" ]; then
  HASH=$(printf "%s" "$REPO_ROOT" | cksum | awk '{print $1}')
  REPOHUB_DEV_INSTANCE_ID="wt${HASH}"
else
  REPOHUB_DEV_INSTANCE_ID=$(printf "%s" "$REPOHUB_DEV_INSTANCE_ID" | tr -cd '[:alnum:]')
  if [ -z "$REPOHUB_DEV_INSTANCE_ID" ]; then
    REPOHUB_DEV_INSTANCE_ID="custom"
  fi
  HASH=$(printf "%s" "$REPOHUB_DEV_INSTANCE_ID" | cksum | awk '{print $1}')
fi
export REPOHUB_DEV_INSTANCE_ID

if [ -z "${REPOHUB_DEV_PORT:-}" ]; then
  if [ "$REPO_ROOT" = "$PRIMARY_REPO" ]; then
    REPOHUB_DEV_PORT=1420
  else
    REPOHUB_DEV_PORT=$((15000 + (HASH % 1000)))
  fi
  export REPOHUB_DEV_PORT
fi

if [ -z "${REPOHUB_DEV_HMR_PORT:-}" ]; then
  REPOHUB_DEV_HMR_PORT=$((REPOHUB_DEV_PORT + 1))
  export REPOHUB_DEV_HMR_PORT
fi

if [ -z "${REPOHUB_DEV_BRIDGE_PORT:-}" ]; then
  if [ "$REPO_ROOT" = "$PRIMARY_REPO" ]; then
    REPOHUB_DEV_BRIDGE_PORT=17654
  else
    REPOHUB_DEV_BRIDGE_PORT=$((18000 + (HASH % 1000)))
  fi
  export REPOHUB_DEV_BRIDGE_PORT
fi

if [ -z "${REPOHUB_STATE_LOG_DIR:-}" ]; then
  REPOHUB_STATE_LOG_DIR="$REPO_ROOT/.repohub-gui-state-log/$REPOHUB_DEV_INSTANCE_ID"
  export REPOHUB_STATE_LOG_DIR
fi

CONFIG_FILE="${TMPDIR:-/tmp}/repohub-gui-tauri-dev-${REPOHUB_DEV_INSTANCE_ID}.json"
LOG_FILE="${TMPDIR:-/tmp}/repohub-gui-dev-${REPOHUB_DEV_INSTANCE_ID}.log"
APP_LABEL="RepoHub GUI Dev ${REPOHUB_DEV_INSTANCE_ID}"
APP_ID="com.repohub.gui.dev.${REPOHUB_DEV_INSTANCE_ID}"

cat > "$CONFIG_FILE" <<EOF
{
  "productName": "$APP_LABEL",
  "identifier": "$APP_ID",
  "build": {
    "beforeDevCommand": "REPOHUB_DEV_PORT=$REPOHUB_DEV_PORT REPOHUB_DEV_HMR_PORT=$REPOHUB_DEV_HMR_PORT npm run dev",
    "devUrl": "http://localhost:$REPOHUB_DEV_PORT"
  },
  "app": {
    "windows": [
      {
        "title": "$APP_LABEL",
        "width": 1440,
        "height": 920,
        "minWidth": 1080,
        "minHeight": 720,
        "titleBarStyle": "Overlay",
        "hiddenTitle": true
      }
    ]
  }
}
EOF

KM_REPO_TASKS_ROOT="$KM_REPO_TASKS_ROOT" \
REPOHUB_DEV_BRIDGE_PORT="$REPOHUB_DEV_BRIDGE_PORT" \
REPOHUB_STATE_LOG_DIR="$REPOHUB_STATE_LOG_DIR" \
nohup npx tauri dev --config "$CONFIG_FILE" > "$LOG_FILE" 2>&1 &

cat <<EOF
🚀 RepoHub GUI launching...
📁 Harness root: $KM_REPO_TASKS_ROOT
🧩 Instance: $REPOHUB_DEV_INSTANCE_ID
🌐 Vite: http://localhost:$REPOHUB_DEV_PORT
🌉 Bridge: http://127.0.0.1:$REPOHUB_DEV_BRIDGE_PORT
🪵 State log dir: $REPOHUB_STATE_LOG_DIR
⚙️  Tauri config override: $CONFIG_FILE
📖 Logs: tail -f $LOG_FILE
⚠️  To stop this dev instance: pkill -f "$CONFIG_FILE"
EOF
