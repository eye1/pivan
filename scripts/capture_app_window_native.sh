#!/usr/bin/env bash
# Capture a target app/window through the running RepoHub GUI bridge.
#
# The window lookup may run in this shell, but the actual screenshot is requested
# through RepoHub GUI's bridge so the production app owns the screencapture child
# process and its stable Screen Recording/TCC identity is used.
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-/tmp/repohub-gui-native-window.png}
OWNER=${2:-repohub-gui}
PORT=${REPOHUB_CAPTURE_BRIDGE_PORT:-${REPOHUB_PROD_BRIDGE_PORT:-${REPOHUB_SMOKE_BRIDGE_PORT:-${REPOHUB_DEV_BRIDGE_PORT:-17654}}}}
URL="http://127.0.0.1:${PORT}/command"

WINDOW_ID=$(swift "$ROOT_DIR/scripts/window_id.swift" "$OWNER")
sleep 0.2

OUT_ABS=$(python3 -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "$OUT")
mkdir -p "$(dirname "$OUT_ABS")"

PAYLOAD=$(python3 -c 'import json,sys; print(json.dumps({"type":"capture-window","windowId":int(sys.argv[1]),"out":sys.argv[2],"responseTimeoutMs":30000}))' "$WINDOW_ID" "$OUT_ABS")
RESPONSE=$(curl -sS -X POST "$URL" -H 'Content-Type: application/json' --data-binary "$PAYLOAD")

python3 -c 'import json,sys
payload=json.loads(sys.stdin.read())
if not payload.get("ok"):
    print(json.dumps(payload, indent=2), file=sys.stderr)
    raise SystemExit(1)
result=payload.get("result", {})
print(result.get("outputPath") or result.get("out") or "")
print(json.dumps(result, indent=2), file=sys.stderr)
' <<EOF
$RESPONSE
EOF
