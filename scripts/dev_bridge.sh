#!/usr/bin/env bash
set -euo pipefail

. "$(cd "$(dirname "$0")" && pwd -P)/python_runtime.sh"

PORT=${PIVAN_DEV_BRIDGE_PORT:-${PIVAN_SMOKE_BRIDGE_PORT:-17654}}
URL="http://127.0.0.1:${PORT}"

usage() {
  cat <<'USAGE'
Usage:
  scripts/dev_bridge.sh health
  scripts/dev_bridge.sh wait-health [timeout-ms]
  scripts/dev_bridge.sh get-state
  scripts/dev_bridge.sh get-memory
  scripts/dev_bridge.sh get-dom-stats
  scripts/dev_bridge.sh get-about-info
  scripts/dev_bridge.sh get-rendering-status <expected-about-json-file> [sample-ms]
  scripts/dev_bridge.sh memory-diagnostic-export [profiler-limit]
  scripts/dev_bridge.sh open-about
  scripts/dev_bridge.sh open-cockpit
  scripts/dev_bridge.sh toggle-cockpit
  scripts/dev_bridge.sh open-pi-session
  scripts/dev_bridge.sh close-pi-session [session-id]
  scripts/dev_bridge.sh send-pi-input <text>
  scripts/dev_bridge.sh capture-self <out> [css-selector]
  scripts/dev_bridge.sh open-git-diff <path>
  scripts/dev_bridge.sh close-active-tab
  scripts/dev_bridge.sh close-all-diff-tabs
  scripts/dev_bridge.sh dispatch '<redux-action-json>'
  scripts/dev_bridge.sh click-selector '<css-selector>' [index]
  scripts/dev_bridge.sh contextmenu-selector '<css-selector>' [index]
  scripts/dev_bridge.sh focus-selector '<css-selector>' [index]
  scripts/dev_bridge.sh press-escape-selector '<css-selector>' [index]
  scripts/dev_bridge.sh set-input-value '<css-selector>' <value> [index]
  scripts/dev_bridge.sh scroll-selector '<css-selector>' <scroll-top> [scroll-left] [index]
  scripts/dev_bridge.sh assert-selector '<css-selector>' [index]
  scripts/dev_bridge.sh assert-text <text> [css-selector]
  scripts/dev_bridge.sh wait-for-selector '<css-selector>' [timeout-ms] [index]
  scripts/dev_bridge.sh wait-for-text <text> [timeout-ms] [css-selector]
  scripts/dev_bridge.sh raw '<command-json>'

Examples:
  scripts/dev_bridge.sh wait-health 60000
  scripts/dev_bridge.sh get-state
  scripts/dev_bridge.sh get-memory
  scripts/dev_bridge.sh get-dom-stats
  scripts/dev_bridge.sh get-about-info
  scripts/dev_bridge.sh memory-diagnostic-export 15
  scripts/dev_bridge.sh open-about
  scripts/dev_bridge.sh open-cockpit
  scripts/dev_bridge.sh open-pi-session
  scripts/dev_bridge.sh close-pi-session
  scripts/dev_bridge.sh send-pi-input 'Say smoke ok and stop.'
  scripts/dev_bridge.sh capture-self "$PIVAN_TASK_SCRATCH/screenshots/self-<unique-run>.png"
  scripts/dev_bridge.sh open-git-diff '/abs/path/to/file.ts'
  scripts/dev_bridge.sh assert-selector '.tab-panel-inner.is-active'
  scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000
  scripts/dev_bridge.sh dispatch '{"type":"uiPrefs/sidebarHiddenSet","payload":true}'
  scripts/dev_bridge.sh click-selector '.agent-diff-edit-tab' 0
  scripts/dev_bridge.sh contextmenu-selector '.file-node-button' 0
  scripts/dev_bridge.sh set-input-value '.workspace-setup-panel input' '/tmp/not-a-workspace'
  scripts/dev_bridge.sh scroll-selector '.markdown-preview-wrapper' 1200
USAGE
}

post_json() {
  tmp_body=$(mktemp "${TMPDIR:-/tmp}/pivan-bridge.XXXXXX")
  status=$(curl -sS -o "$tmp_body" -w '%{http_code}' -X POST "$URL/command" \
    -H 'Content-Type: application/json' \
    --data-binary "$1") || {
      code=$?
      cat "$tmp_body"
      rm -f "$tmp_body"
      printf '\n'
      exit "$code"
    }
  cat "$tmp_body"
  rm -f "$tmp_body"
  printf '\n'
  case "$status" in
    2*) ;;
    *) exit 22 ;;
  esac
}

wait_health() {
  if [ -n "${1:-}" ]; then
    timeout_ms=$1
  else
    timeout_ms=${PIVAN_DEV_BRIDGE_WAIT_TIMEOUT_MS:-60000}
  fi

  case "$timeout_ms" in
    ''|*[!0-9]*) echo "wait-health timeout must be a non-negative integer in milliseconds" >&2; exit 2 ;;
  esac

  deadline=$(( $(date +%s) + (timeout_ms + 999) / 1000 ))
  echo "Waiting for dev bridge health at $URL/health (timeout ${timeout_ms}ms)..." >&2

  while :; do
    tmp_body=$(mktemp "${TMPDIR:-/tmp}/pivan-bridge-health.XXXXXX")
    ready_body=$(mktemp "${TMPDIR:-/tmp}/pivan-bridge-ready.XXXXXX")
    if curl -fsS --max-time 2 -o "$tmp_body" "$URL/health" >/dev/null 2>&1; then
      ready_status=$(curl -sS --max-time 3 -o "$ready_body" -w '%{http_code}' -X POST "$URL/command" \
        -H 'Content-Type: application/json' \
        --data-binary '{"type":"get-state","responseTimeoutMs":1000}' 2>/dev/null || true)
      case "$ready_status" in
        2*)
          cat "$tmp_body"
          rm -f "$tmp_body" "$ready_body"
          printf '\n'
          exit 0
          ;;
      esac
    fi
    rm -f "$tmp_body" "$ready_body"

    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "Dev bridge did not become healthy within ${timeout_ms}ms: $URL/health" >&2
      echo "Set PIVAN_DEV_BRIDGE_PORT to the bridge port printed by launch-dev.sh for isolated worktrees." >&2
      echo "The bridge must answer /health and complete a get-state command before wait-health succeeds." >&2
      exit 1
    fi

    sleep 1
  done
}

json_type() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":sys.argv[1]}))' "$1"
}

json_capture_self() {
  pivan_python -c 'import json,os,sys
payload={"type":"capture-self","out":os.path.abspath(sys.argv[1]),"responseTimeoutMs":30000}
if len(sys.argv) > 2 and sys.argv[2]: payload["selector"] = sys.argv[2]
print(json.dumps(payload))' "$1" "${2:-}"
}

json_with_path() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":sys.argv[1],"path":sys.argv[2]}))' "$1" "$2"
}

json_selector() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":sys.argv[1],"selector":sys.argv[2],"index":int(sys.argv[3])}))' "$1" "$2" "$3"
}

json_set_input_value() {
  pivan_python -c 'import json,sys; print(json.dumps({"type":"set-input-value","selector":sys.argv[1],"value":sys.argv[2],"index":int(sys.argv[3])}))' "$1" "$2" "$3"
}

json_scroll_selector() {
  pivan_python -c 'import json,sys; payload={"type":"scroll-selector","selector":sys.argv[1],"scrollTop":int(sys.argv[2]),"scrollLeft":int(sys.argv[3]),"index":int(sys.argv[4])}; print(json.dumps(payload))' "$1" "$2" "$3" "$4"
}

json_wait_selector() {
  pivan_python -c 'import json,sys; timeout=int(sys.argv[3]); print(json.dumps({"type":"wait-for-selector","selector":sys.argv[1],"timeoutMs":timeout,"responseTimeoutMs":timeout+1000,"index":int(sys.argv[2])}))' "$1" "$2" "$3"
}

json_text() {
  pivan_python -c 'import json,sys; payload={"type":sys.argv[1],"text":sys.argv[2]};
if len(sys.argv) > 3 and sys.argv[3]: payload["selector"] = sys.argv[3]
print(json.dumps(payload))' "$1" "$2" "${3:-}"
}

json_wait_text() {
  pivan_python -c 'import json,sys; timeout=int(sys.argv[2]); payload={"type":"wait-for-text","text":sys.argv[1],"timeoutMs":timeout,"responseTimeoutMs":timeout+1000};
if len(sys.argv) > 3 and sys.argv[3]: payload["selector"] = sys.argv[3]
print(json.dumps(payload))' "$1" "$2" "${3:-}"
}

case "${1:-}" in
  health)
    curl -fsS "$URL/health"
    printf '\n'
    ;;
  wait-health)
    if [ $# -gt 2 ]; then usage >&2; exit 2; fi
    wait_health "${2:-}"
    ;;
  get-state|get-memory|get-dom-stats|get-about-info|open-about|open-cockpit|toggle-cockpit|open-pi-session|close-active-tab|close-all-diff-tabs)
    json_type "$1" | while IFS= read -r json; do post_json "$json"; done
    ;;
  get-rendering-status)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys
try:
    duration = int(sys.argv[2])
    if not sys.argv[2].isdigit() or not 1 <= duration <= 1000: raise ValueError("sample-ms must be 1..1000")
    with open(sys.argv[1], encoding="utf-8") as source: saved = json.load(source)
    identity = saved.get("result", {}).get("about", saved)
    keys = ("pid", "workspaceRoot", "buildMode", "devInstanceId", "devPort", "devBridgePort", "commitSha")
    expected = {key: identity[key] for key in keys}
    print(json.dumps({"type":"get-rendering-status", "sampleMs":duration, "expectedIdentity":expected, "responseTimeoutMs":10000}))
except (ValueError, TypeError, KeyError, AttributeError, OSError) as error:
    print("get-rendering-status: invalid duration or expected About identity file: " + str(error), file=sys.stderr)
    sys.exit(2)' "$2" "${3-250}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  memory-diagnostic-export)
    if [ $# -gt 2 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; payload={"type":"memory-diagnostic-export","responseTimeoutMs":20000};
if len(sys.argv) > 1 and sys.argv[1]: payload["limit"] = int(sys.argv[1])
print(json.dumps(payload))' "${2:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  close-pi-session)
    if [ $# -gt 2 ]; then usage >&2; exit 2; fi
    if [ $# -eq 2 ]; then
      pivan_python -c 'import json,sys; print(json.dumps({"type":"close-pi-session","sessionId":sys.argv[1]}))' "$2" | while IFS= read -r json; do post_json "$json"; done
    else
      json_type "$1" | while IFS= read -r json; do post_json "$json"; done
    fi
    ;;
  capture-self)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json_capture_self "$2" "${3:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  open-git-diff)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    json_with_path "$1" "$2" | while IFS= read -r json; do post_json "$json"; done
    ;;
  send-pi-input)
    shift
    if [ $# -eq 0 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; print(json.dumps({"type":"send-pi-input","text":" ".join(sys.argv[1:])}))' "$@" | while IFS= read -r json; do post_json "$json"; done
    ;;
  dispatch)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    pivan_python -c 'import json,sys; print(json.dumps({"type":"dispatch","action":json.loads(sys.argv[1])}))' "$2" | while IFS= read -r json; do post_json "$json"; done
    ;;
  focus-selector|press-escape-selector)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json=$(pivan_python -c 'import json,re,sys
command,selector,index=sys.argv[1:]
if not selector.strip():
    sys.exit(command + " requires a nonempty selector")
if not re.fullmatch(r"[0-9]+", index) or int(index) > 9007199254740991:
    sys.exit(command + " requires a nonnegative integer index")
print(json.dumps({"type":command,"selector":selector,"index":int(index)}))' "$1" "$2" "${3-0}") || exit 2
    post_json "$json"
    ;;
  click-selector|contextmenu-selector|assert-selector)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json_selector "$1" "$2" "${3:-0}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  set-input-value)
    if [ $# -lt 3 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json_set_input_value "$2" "$3" "${4:-0}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  scroll-selector)
    if [ $# -lt 3 ] || [ $# -gt 5 ]; then usage >&2; exit 2; fi
    json_scroll_selector "$2" "$3" "${4:-0}" "${5:-0}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  assert-text)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    json_text "$1" "$2" "${3:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  wait-for-selector)
    if [ $# -lt 2 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json_wait_selector "$2" "${4:-0}" "${3:-5000}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  wait-for-text)
    if [ $# -lt 2 ] || [ $# -gt 4 ]; then usage >&2; exit 2; fi
    json_wait_text "$2" "${3:-5000}" "${4:-}" | while IFS= read -r json; do post_json "$json"; done
    ;;
  raw)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    post_json "$2"
    ;;
  -h|--help|help|"")
    usage
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
