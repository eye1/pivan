#!/usr/bin/env bash
# Capture a target app/window through the stable production RepoHub GUI bridge.
#
# This is the single public screenshot helper for RepoHub GUI smoke evidence.
# The window lookup runs here, but the actual screenshot is requested through
# RepoHub GUI's bridge so the stable production app owns the screencapture child
# process and its Screen Recording/TCC identity is used. Dev builds are targets
# only; they should not capture other apps.
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-/tmp/repohub-gui-window.png}
OWNER=${2:-RepoHub GUI}
PORT=${REPOHUB_CAPTURE_BRIDGE_PORT:-${REPOHUB_PROD_BRIDGE_PORT:-${REPOHUB_SMOKE_BRIDGE_PORT:-17654}}}
URL="http://127.0.0.1:${PORT}/command"
HEALTH_URL="http://127.0.0.1:${PORT}/health"

cd "$ROOT_DIR"

if ! curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
  echo "RepoHub GUI production bridge is not healthy on port $PORT." >&2
  echo "Start the stable production bridge before capture:" >&2
  echo "  REPOHUB_SMOKE_BRIDGE_PORT=$PORT scripts/launch_prod_smoke_bridge.sh" >&2
  echo "Then retry:" >&2
  echo "  REPOHUB_CAPTURE_BRIDGE_PORT=$PORT scripts/capture_app_window.sh <out.png> <target-window-owner>" >&2
  exit 1
fi

# Ensure helper commands below talk to the production/smoke bridge, even if the
# caller has a per-task dev bridge port in the environment for driving the target.
unset REPOHUB_DEV_BRIDGE_PORT
REPOHUB_SMOKE_BRIDGE_PORT="$PORT" scripts/dev_bridge.sh wait-health 60000 >/dev/null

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
owner=result.get("captureOwnerProcess") or "RepoHub GUI"
if owner != "RepoHub GUI":
    print(json.dumps(result, indent=2), file=sys.stderr)
    print(f"unexpected capture owner: {owner}", file=sys.stderr)
    raise SystemExit(1)
print(result.get("outputPath") or result.get("out") or "")
print(json.dumps(result, indent=2), file=sys.stderr)
' <<EOF
$RESPONSE
EOF
