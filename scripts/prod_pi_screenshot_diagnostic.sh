#!/usr/bin/env bash
# Drive a production RepoHub GUI Pi RPC session to take a screenshot of another app.
#
# This intentionally differs from scripts/capture_app_window.sh: the screenshot
# command is sent through the production app's Pi RPC subprocess so the process
# tree is RepoHub GUI -> pi -> bash -> screencapture. Use it when diagnosing
# whether production Screen Recording/TCC applies to Pi-triggered screenshots.
set -eu

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
PORT=${REPOHUB_SMOKE_BRIDGE_PORT:-${REPOHUB_DEV_BRIDGE_PORT:-17654}}
TARGET_APP="Calculator"
TIMESTAMP=$(date '+%Y%m%d-%H%M%S')
OUT="$ROOT_DIR/tmp/screenshots/prod-pi-cross-app-$TIMESTAMP.png"
DIAG="$ROOT_DIR/tmp/screenshots/prod-pi-cross-app-$TIMESTAMP-diagnostics.txt"
TIMEOUT_SECONDS=180
OPEN_TARGET=1
LAUNCH_BRIDGE=1
DRY_RUN=0

usage() {
  cat <<'USAGE'
Usage: scripts/prod_pi_screenshot_diagnostic.sh [options]

Trigger a screenshot of another macOS app from a production RepoHub GUI Pi RPC
session and save both the PNG and owner/process diagnostics.

Options:
  --target-app NAME    App/window owner to screenshot (default: Calculator)
  --out PATH           Screenshot output path
  --diag PATH          Diagnostics text output path
  --port PORT          Production bridge port (default: 17654)
  --timeout SECONDS    Wait time for Pi to produce diagnostics (default: 180)
  --no-open-target     Do not run `open -a <target-app>` first
  --no-launch          Require an already-running production smoke bridge
  --dry-run            Print the prompt and resolved paths without launching/sending
  -h, --help           Show this help

Production setup:
  ./install-prod.sh
  KM_REPO_TASKS_ROOT=/Users/eyeone/IdeaProjects/km-repo-tasks scripts/launch_prod_smoke_bridge.sh

The generated Pi prompt asks the agent to run `screencapture -x -l<window-id>`
inside its bash tool. On success, the process chain should identify the
capture owner as a child of the stable production RepoHub GUI app.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --target-app)
      if [ $# -lt 2 ]; then echo "--target-app requires a value" >&2; exit 2; fi
      TARGET_APP="$2"
      shift 2
      ;;
    --out)
      if [ $# -lt 2 ]; then echo "--out requires a value" >&2; exit 2; fi
      OUT="$2"
      shift 2
      ;;
    --diag)
      if [ $# -lt 2 ]; then echo "--diag requires a value" >&2; exit 2; fi
      DIAG="$2"
      shift 2
      ;;
    --port)
      if [ $# -lt 2 ]; then echo "--port requires a value" >&2; exit 2; fi
      PORT="$2"
      shift 2
      ;;
    --timeout)
      if [ $# -lt 2 ]; then echo "--timeout requires a value" >&2; exit 2; fi
      TIMEOUT_SECONDS="$2"
      shift 2
      ;;
    --no-open-target)
      OPEN_TARGET=0
      shift
      ;;
    --no-launch)
      LAUNCH_BRIDGE=0
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

case "$PORT" in ''|*[!0-9]*) echo "--port must be numeric" >&2; exit 2 ;; esac
case "$TIMEOUT_SECONDS" in ''|*[!0-9]*) echo "--timeout must be numeric seconds" >&2; exit 2 ;; esac

mkdir -p "$(dirname "$OUT")" "$(dirname "$DIAG")"
OUT=$(python3 -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "$OUT")
DIAG=$(python3 -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "$DIAG")
PROMPT_FILE=$(mktemp "${TMPDIR:-/tmp}/repohub-prod-pi-screenshot-prompt.XXXXXX")

cat > "$PROMPT_FILE" <<PROMPT
Production Pi screenshot diagnostic. Use your bash tool to execute the exact shell script below. Do not edit repo files. The target app/window owner is: $TARGET_APP. This must create a screenshot from this production RepoHub GUI Pi RPC session, not from an external terminal.

/bin/bash <<'SCRIPT'
set -u
WORKTREE="$ROOT_DIR"
DIAG="$DIAG"
SHOT="$OUT"
TARGET_APP="$TARGET_APP"
SCRIPT_PATH="$ROOT_DIR/scripts/window_id.swift"
mkdir -p "\$(dirname "\$DIAG")" "\$(dirname "\$SHOT")"
TMPDIR_CAPTURE="$ROOT_DIR/tmp/prod-pi-screenshot-diagnostic"
mkdir -p "\$TMPDIR_CAPTURE"
WIN_OUT="\$TMPDIR_CAPTURE/window_id.stdout"
WIN_ERR="\$TMPDIR_CAPTURE/window_id.stderr"
CAP_OUT="\$TMPDIR_CAPTURE/screencapture.stdout"
CAP_ERR="\$TMPDIR_CAPTURE/screencapture.stderr"
: > "\$WIN_OUT"
: > "\$WIN_ERR"
: > "\$CAP_OUT"
: > "\$CAP_ERR"
{
  echo "Production Pi screenshot diagnostic"
  echo "timestamp: \$(date '+%Y-%m-%d %H:%M:%S %z')"
  echo "host: \$(hostname)"
  echo "cwd: \$(pwd)"
  echo "target_app: \$TARGET_APP"
  echo "invocation_shell_pid: \$\$"
  echo "diagnostic_path: \$DIAG"
  echo "screenshot_path: \$SHOT"
  echo
  echo "== focused process snapshot before capture =="
  ps -axo pid,ppid,pgid,stat,etime,comm,args | awk -v target="\$TARGET_APP" 'NR==1 || /RepoHub GUI|[[:space:]]pi([[:space:]]|$)|[b]ash|[s]creencapture|Calculator/ || index(\$0, target)'
  echo
  echo "== current bash ancestry =="
  pid=\$\$
  while [ -n "\$pid" ] && [ "\$pid" != "0" ]; do
    ps -o pid=,ppid=,pgid=,stat=,etime=,comm=,args= -p "\$pid" || true
    pid=\$(ps -o ppid= -p "\$pid" | tr -d ' ')
  done
  echo
  echo "== window_id command =="
  echo "swift '\$SCRIPT_PATH' '\$TARGET_APP'"
} > "\$DIAG" 2>&1

swift "\$SCRIPT_PATH" "\$TARGET_APP" >"\$WIN_OUT" 2>"\$WIN_ERR"
WIN_RC=\$?
{
  echo "== window_id stdout =="
  cat "\$WIN_OUT"
  echo "== window_id stderr =="
  cat "\$WIN_ERR"
  echo "== window_id exit code =="
  echo "\$WIN_RC"
} >> "\$DIAG" 2>&1

WINDOW_ID=""
if [ "\$WIN_RC" -eq 0 ]; then
  WINDOW_ID=\$(awk 'match(\$0, /[0-9]+/) { print substr(\$0, RSTART, RLENGTH); exit }' "\$WIN_OUT")
fi
{
  echo "== selected window id =="
  if [ -n "\$WINDOW_ID" ]; then echo "\$WINDOW_ID"; else echo "<none>"; fi
} >> "\$DIAG" 2>&1

CAP_RC=999
if [ -n "\$WINDOW_ID" ]; then
  rm -f "\$SHOT"
  {
    echo "== screencapture command =="
    echo "screencapture -x -l\$WINDOW_ID '\$SHOT'"
  } >> "\$DIAG" 2>&1
  screencapture -x -l"\$WINDOW_ID" "\$SHOT" >"\$CAP_OUT" 2>"\$CAP_ERR" &
  CAP_PID=\$!
  {
    echo "== screencapture spawned ps =="
    echo "screencapture_pid: \$CAP_PID"
    ps -o pid,ppid,pgid,stat,etime,comm,args -p "\$CAP_PID" || true
    echo "== current bash immediate children during capture =="
    ps -axo pid,ppid,pgid,stat,etime,comm,args | awk -v p="\$\$" 'NR==1 || \$2==p'
  } >> "\$DIAG" 2>&1
  wait "\$CAP_PID"
  CAP_RC=\$?
else
  {
    echo "== screencapture skipped =="
    echo "No target window id was found."
  } >> "\$DIAG" 2>&1
fi
{
  echo "== screencapture stdout =="
  cat "\$CAP_OUT"
  echo "== screencapture stderr =="
  cat "\$CAP_ERR"
  echo "== screencapture exit code =="
  echo "\$CAP_RC"
  echo "== ls -l screenshot =="
  ls -l "\$SHOT" 2>&1 || true
  echo "== file screenshot =="
  file "\$SHOT" 2>&1 || true
  echo
  echo "== focused process snapshot after capture =="
  ps -axo pid,ppid,pgid,stat,etime,comm,args | awk -v target="\$TARGET_APP" 'NR==1 || /RepoHub GUI|[[:space:]]pi([[:space:]]|$)|[b]ash|[s]creencapture|Calculator/ || index(\$0, target)'
} >> "\$DIAG" 2>&1

printf 'screenshot path: %s\n' "\$SHOT"
printf 'diagnostic path: %s\n' "\$DIAG"
SCRIPT
PROMPT

if [ "$DRY_RUN" -eq 1 ]; then
  echo "target_app=$TARGET_APP"
  echo "port=$PORT"
  echo "out=$OUT"
  echo "diag=$DIAG"
  echo "prompt_file=$PROMPT_FILE"
  echo "--- prompt ---"
  cat "$PROMPT_FILE"
  exit 0
fi

if [ "$OPEN_TARGET" -eq 1 ]; then
  open -a "$TARGET_APP" || true
fi

export REPOHUB_DEV_BRIDGE_PORT="$PORT"
export REPOHUB_SMOKE_BRIDGE_PORT="$PORT"
if ! scripts/dev_bridge.sh health >/dev/null 2>&1; then
  if [ "$LAUNCH_BRIDGE" -ne 1 ]; then
    echo "Production smoke bridge is not healthy on port $PORT and --no-launch was set." >&2
    exit 1
  fi
  KM_REPO_TASKS_ROOT="${KM_REPO_TASKS_ROOT:-$HOME/IdeaProjects/km-repo-tasks}" \
    REPOHUB_SMOKE_BRIDGE_PORT="$PORT" scripts/launch_prod_smoke_bridge.sh
fi
scripts/dev_bridge.sh wait-health 60000 >/dev/null
scripts/dev_bridge.sh open-cockpit >/dev/null
scripts/dev_bridge.sh open-pi-session >/dev/null
scripts/dev_bridge.sh send-pi-input "$(cat "$PROMPT_FILE")" >/dev/null

echo "Sent production Pi screenshot diagnostic prompt"
echo "target_app=$TARGET_APP"
echo "out=$OUT"
echo "diag=$DIAG"

deadline=$(( $(date +%s) + TIMEOUT_SECONDS ))
while :; do
  if [ -f "$DIAG" ] && grep -q "== screencapture exit code ==" "$DIAG" 2>/dev/null; then
    break
  fi
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "Timed out waiting for Pi diagnostic after ${TIMEOUT_SECONDS}s" >&2
    echo "prompt_file=$PROMPT_FILE" >&2
    [ -f "$DIAG" ] && tail -80 "$DIAG" >&2 || true
    exit 1
  fi
  sleep 5
done

if [ ! -s "$OUT" ]; then
  echo "Screenshot file was not produced or is empty: $OUT" >&2
  tail -120 "$DIAG" >&2 || true
  exit 1
fi

FILE_OUTPUT=$(file "$OUT")
echo "$FILE_OUTPUT"
case "$FILE_OUTPUT" in
  *PNG\ image\ data*) ;;
  *)
    echo "Screenshot is not a PNG image: $OUT" >&2
    tail -120 "$DIAG" >&2 || true
    exit 1
    ;;
esac

echo "✅ Production Pi-triggered cross-app screenshot captured"
echo "screenshot=$OUT"
echo "diagnostics=$DIAG"
