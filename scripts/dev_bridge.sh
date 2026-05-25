#!/usr/bin/env bash
set -eu

PORT=${REPOHUB_DEV_BRIDGE_PORT:-17654}
URL="http://127.0.0.1:${PORT}"

usage() {
  cat <<'USAGE'
Usage:
  scripts/dev_bridge.sh health
  scripts/dev_bridge.sh open-cockpit
  scripts/dev_bridge.sh toggle-cockpit
  scripts/dev_bridge.sh open-pi-session
  scripts/dev_bridge.sh send-pi-input <text>
  scripts/dev_bridge.sh dispatch '<redux-action-json>'
  scripts/dev_bridge.sh click-selector '<css-selector>' [index]
  scripts/dev_bridge.sh raw '<command-json>'

Examples:
  scripts/dev_bridge.sh open-cockpit
  scripts/dev_bridge.sh open-pi-session
  scripts/dev_bridge.sh send-pi-input 'Say smoke ok and stop.'
  scripts/dev_bridge.sh dispatch '{"type":"uiPrefs/sidebarHiddenSet","payload":true}'
  scripts/dev_bridge.sh click-selector '.agent-diff-edit-tab' 0
USAGE
}

post_json() {
  curl -fsS -X POST "$URL/command" \
    -H 'Content-Type: application/json' \
    --data-binary "$1"
  printf '\n'
}

case "${1:-}" in
  health)
    curl -fsS "$URL/health"
    printf '\n'
    ;;
  open-cockpit|toggle-cockpit|open-pi-session)
    post_json "{\"type\":\"$1\"}"
    ;;
  send-pi-input)
    shift
    if [ $# -eq 0 ]; then usage >&2; exit 2; fi
    python3 -c 'import json,sys; print(json.dumps({"type":"send-pi-input","text":" ".join(sys.argv[1:])}))' "$@" | while IFS= read -r json; do post_json "$json"; done
    ;;
  dispatch)
    if [ $# -ne 2 ]; then usage >&2; exit 2; fi
    python3 -c 'import json,sys; print(json.dumps({"type":"dispatch","action":json.loads(sys.argv[1])}))' "$2" | while IFS= read -r json; do post_json "$json"; done
    ;;
  click-selector)
    if [ $# -lt 2 ] || [ $# -gt 3 ]; then usage >&2; exit 2; fi
    python3 -c 'import json,sys; print(json.dumps({"type":"click-selector","selector":sys.argv[1],"index":int(sys.argv[2])}))' "$2" "${3:-0}" | while IFS= read -r json; do post_json "$json"; done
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
