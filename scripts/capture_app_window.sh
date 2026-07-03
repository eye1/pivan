#!/usr/bin/env bash
# Capture a target app/window through the stable production RepoHub bridge.
#
# This is the single public screenshot helper for RepoHub smoke evidence.
# The window lookup runs here, but the actual screenshot is requested through
# RepoHub's local capture endpoint so the stable production app owns the
# screencapture child process and its Screen Recording/TCC identity is used.
# Dev builds are targets only; they should not capture other apps.
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-/tmp/repohub-gui-window.png}
OWNER=${2:-RepoHub GUI}
PORT=${REPOHUB_CAPTURE_BRIDGE_PORT:-${REPOHUB_PROD_BRIDGE_PORT:-${REPOHUB_SMOKE_BRIDGE_PORT:-17654}}}
URL="http://127.0.0.1:${PORT}/command"
HEALTH_URL="http://127.0.0.1:${PORT}/health"

cd "$ROOT_DIR"

health_payload=$(curl -fsS "$HEALTH_URL" 2>/dev/null || true)
if [ -z "$health_payload" ]; then
  echo "RepoHub production capture endpoint is not healthy on port $PORT." >&2
  echo "Expected current production builds to expose a local capture-only endpoint by default." >&2
  echo "Diagnostics:" >&2
  scripts/prod_app_identity.sh --no-guidance >&2 || true
  echo "Next steps:" >&2
  echo "  1. Rebuild/install/restart the stable production app from a build that includes the capture endpoint:" >&2
  echo "     ./install-prod.sh && ./launch-prod.sh" >&2
  echo "     (use launch-prod.sh, not LaunchServices 'open', so the capture endpoint environment is inherited)" >&2
  echo "  2. If using a non-default port, launch production with REPOHUB_CAPTURE_BRIDGE_PORT=$PORT." >&2
  echo "  3. Retry this helper; do not fall back to terminal/dev-owned screencapture for visual smoke." >&2
  exit 1
fi

mode=$(printf '%s' "$health_payload" | python3 -c 'import json,sys; print((json.load(sys.stdin).get("mode") or "unknown"))' 2>/dev/null || echo unknown)
capture_enabled=$(printf '%s' "$health_payload" | python3 -c 'import json,sys; print("yes" if json.load(sys.stdin).get("captureWindow") else "no")' 2>/dev/null || echo no)
if [ "$capture_enabled" != "yes" ]; then
  echo "RepoHub bridge on port $PORT is healthy but does not advertise capture-window support." >&2
  echo "health=$health_payload" >&2
  exit 1
fi

WINDOW_INFO=$(swift "$ROOT_DIR/scripts/window_id.swift" --json "$OWNER")
sleep 0.2

OUT_ABS=$(python3 -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "$OUT")
mkdir -p "$(dirname "$OUT_ABS")"

PAYLOAD=$(python3 -c 'import json,sys
window=json.loads(sys.argv[1])
bounds=window.get("bounds") or {}
payload={
    "type":"capture-window",
    "windowId":int(window.get("windowId") or 0),
    "out":sys.argv[2],
    "fallbackRect": {
        "x": int(bounds.get("x") or 0),
        "y": int(bounds.get("y") or 0),
        "width": int(bounds.get("width") or 0),
        "height": int(bounds.get("height") or 0),
    },
    "targetWindow": window,
    "responseTimeoutMs":30000,
}
print(json.dumps(payload))
' "$WINDOW_INFO" "$OUT_ABS")
RESPONSE=$(curl -sS -X POST "$URL" -H 'Content-Type: application/json' --data-binary "$PAYLOAD")

python3 -c 'import json,sys
payload=json.loads(sys.stdin.read())
if not payload.get("ok"):
    print(json.dumps(payload, indent=2), file=sys.stderr)
    result = payload.get("result", {}) if isinstance(payload.get("result"), dict) else {}
    error = result.get("error") or payload.get("error") or ""
    if "window-id" in error:
        print("capture failed inside RepoHub: macOS screencapture could not read the target window or fallback rectangle", file=sys.stderr)
        print("verify the stable RepoHub app has Screen Recording permission, was launched with ./launch-prod.sh, and the target window is visible/unobscured", file=sys.stderr)
    raise SystemExit(1)
result=payload.get("result", {})
owner=result.get("captureOwnerProcess") or "RepoHub GUI"
if owner != "RepoHub GUI":
    print(json.dumps(result, indent=2), file=sys.stderr)
    print(f"unexpected capture owner: {owner}", file=sys.stderr)
    raise SystemExit(1)
if not result.get("pngSignatureOk"):
    print(json.dumps(result, indent=2), file=sys.stderr)
    print("capture output did not pass PNG signature check", file=sys.stderr)
    raise SystemExit(1)
print(result.get("outputPath") or result.get("out") or "")
print(json.dumps(result, indent=2), file=sys.stderr)
' <<EOF
$RESPONSE
EOF
printf 'captureBridgeMode=%s\n' "$mode" >&2
