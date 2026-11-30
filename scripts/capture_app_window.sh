#!/usr/bin/env bash
# Capture Pivan's own app content through the local bridge without macOS
# Screen Recording / screencapture. The optional second argument is retained for
# backwards compatibility and ignored; pass a CSS selector as the third argument
# to capture a specific DOM subtree.
set -eu

usage() {
  cat <<'USAGE'
Usage: scripts/capture_app_window.sh [-h|--help] [OUTPUT_PNG [_ignored [CSS_SELECTOR]]]

Captures the Pivan app that owns the selected bridge port and prints the PNG path.
Without OUTPUT_PNG the file goes under canonical task scratch (needs PIVAN_TASK_PATH
and PIVAN_WORKSPACE_ROOT).

Bridge port: PIVAN_CAPTURE_BRIDGE_PORT, else PIVAN_DEV_BRIDGE_PORT, else
PIVAN_PROD_BRIDGE_PORT, else PIVAN_SMOKE_BRIDGE_PORT, else 17654. The selected port
is printed to stderr.
USAGE
}

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
esac

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-}
_SELECTOR_COMPAT=${2:-Pivan}
SELECTOR=${3:-}
PORT=${PIVAN_CAPTURE_BRIDGE_PORT:-${PIVAN_DEV_BRIDGE_PORT:-${PIVAN_PROD_BRIDGE_PORT:-${PIVAN_SMOKE_BRIDGE_PORT:-17654}}}}
URL="http://127.0.0.1:${PORT}/command"
HEALTH_URL="http://127.0.0.1:${PORT}/health"

cd "$ROOT_DIR"
. "$ROOT_DIR/scripts/python_runtime.sh"
pivan_select_python || exit $?

# Normal task capture is canonical, unique and independent of source CWD.
if [ -z "$OUT" ]; then
  OUT=$("$PYTHON" - "$ROOT_DIR" <<'PY'
import os, sys, uuid
from datetime import datetime, timezone
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]) / "tools/pivan-harness/runtime/agent"))
from task_scratch import task_scratch_path, no_symlink_components
scratch = task_scratch_path(os.environ["PIVAN_TASK_PATH"], os.environ["PIVAN_WORKSPACE_ROOT"], create=True, category="evidence")
folder = scratch / "screenshots"
no_symlink_components(folder, scratch)
folder.mkdir(mode=0o700, exist_ok=True)
print(folder / (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ") + "-" + uuid.uuid4().hex + ".png"))
PY
  )
fi

health_payload=$(curl -fsS "$HEALTH_URL" 2>/dev/null || true)
if [ -z "$health_payload" ]; then
  echo "Pivan capture endpoint is not healthy on port $PORT." >&2
  echo "Launch the stable app with ./launch-prod.sh, then retry." >&2
  scripts/prod_app_identity.sh --no-guidance >&2 || true
  exit 1
fi

capture_self_enabled=$(printf '%s' "$health_payload" | "$PYTHON" -c 'import json,sys; print("yes" if json.load(sys.stdin).get("captureSelf") else "no")' 2>/dev/null || echo no)
if [ "$capture_self_enabled" != "yes" ]; then
  echo "Pivan bridge on port $PORT is healthy but does not advertise capture-self support." >&2
  echo "health=$health_payload" >&2
  echo "Rebuild/restart Pivan from a version that includes self-snapshot capture." >&2
  exit 1
fi

OUT_ABS=$("$PYTHON" -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "$OUT")
mkdir -p "$(dirname "$OUT_ABS")"

PAYLOAD=$("$PYTHON" -c 'import json,sys
payload={"type":"capture-self","out":sys.argv[1],"responseTimeoutMs":30000}
if len(sys.argv) > 2 and sys.argv[2]: payload["selector"] = sys.argv[2]
print(json.dumps(payload))
' "$OUT_ABS" "$SELECTOR")
RESPONSE=$(curl -sS -X POST "$URL" -H 'Content-Type: application/json' --data-binary "$PAYLOAD")

"$PYTHON" -c 'import json,sys
payload=json.loads(sys.stdin.read())
if not payload.get("ok"):
    print(json.dumps(payload, indent=2), file=sys.stderr)
    raise SystemExit(1)
result=payload.get("result", {})
if result.get("captureOwnerProcess") != "Pivan":
    print(json.dumps(result, indent=2), file=sys.stderr)
    print("unexpected capture owner", file=sys.stderr)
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
printf 'captureBridgePort=%s\n' "$PORT" >&2
printf 'captureBridgeMode=%s\n' "$(printf '%s' "$health_payload" | "$PYTHON" -c 'import json,sys; print(json.load(sys.stdin).get("mode") or "unknown")' 2>/dev/null || echo unknown)" >&2
