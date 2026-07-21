#!/usr/bin/env bash
# Report the macOS identity that matters for Pivan production screenshots.
#
# This intentionally does not try to read the macOS TCC database: recent macOS
# versions usually deny direct reads. Instead it prints the stable app path,
# bundle identifier, signing team, and active process paths so agents can decide
# whether a Screen Recording prompt is a real blocker or stale/noisy guidance.
set -u

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
APP_NAME="Pivan.app"
DEFAULT_APP="$HOME/Applications/$APP_NAME"
APP_PATH="${PIVAN_PROD_APP_PATH:-$DEFAULT_APP}"
SHOW_PROCESSES=1
SHOW_GUIDANCE=1

usage() {
  cat <<'USAGE'
Usage: scripts/prod_app_identity.sh [options]

Print production app path/signature/process diagnostics relevant to macOS
Screen Recording/TCC prompts.

Options:
  --app PATH           Inspect this .app path instead of ~/Applications/Pivan.app
  --no-processes       Do not print running Pivan processes
  --no-guidance        Do not print Screen Recording guidance
  -h, --help           Show this help
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --app)
      if [ $# -lt 2 ]; then echo "--app requires a value" >&2; exit 2; fi
      APP_PATH="$2"
      shift 2
      ;;
    --no-processes)
      SHOW_PROCESSES=0
      shift
      ;;
    --no-guidance)
      SHOW_GUIDANCE=0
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

INFO_PLIST="$APP_PATH/Contents/Info.plist"
APP_BIN="$APP_PATH/Contents/MacOS/Pivan"

is_default_path=no
if [ "$APP_PATH" = "$DEFAULT_APP" ]; then
  is_default_path=yes
fi

printf '%s\n' "Pivan production identity diagnostics"
printf '%s\n' "app_path=$APP_PATH"
printf '%s\n' "default_stable_path=$DEFAULT_APP"
printf '%s\n' "uses_default_stable_path=$is_default_path"

if [ ! -d "$APP_PATH" ]; then
  printf '%s\n' "app_exists=no"
  printf '%s\n' "status=missing-installed-app"
else
  printf '%s\n' "app_exists=yes"
  if [ -f "$INFO_PLIST" ]; then
    bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$INFO_PLIST" 2>/dev/null || true)
    executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$INFO_PLIST" 2>/dev/null || true)
    if [ -n "$executable" ]; then
      APP_BIN="$APP_PATH/Contents/MacOS/$executable"
    fi
    printf '%s\n' "bundle_identifier=${bundle_id:-unknown}"
    printf '%s\n' "bundle_executable=${executable:-unknown}"
  else
    printf '%s\n' "info_plist=missing"
  fi

  if [ -x "$APP_BIN" ]; then
    printf '%s\n' "app_binary=$APP_BIN"
  else
    printf '%s\n' "app_binary=missing-or-not-executable"
  fi

  if command -v codesign >/dev/null 2>&1; then
    printf '%s\n' "codesign_summary_start"
    codesign -dvv "$APP_PATH" 2>&1 | grep -E 'Identifier=|TeamIdentifier=|Signed Time=|Authority=|Runtime Version=' | sed 's/^/  /' || true
    printf '%s\n' "codesign_summary_end"
  else
    printf '%s\n' "codesign=not-found"
  fi
fi

if [ "$SHOW_PROCESSES" -eq 1 ]; then
  printf '%s\n' "running_processes_start"
  PROCESS_SNAPSHOT=$(mktemp "${TMPDIR:-/tmp}/pivan-prod-processes.XXXXXX")
  CHILD_PIDS=$(mktemp "${TMPDIR:-/tmp}/pivan-prod-children.XXXXXX")
  trap 'rm -f "$PROCESS_SNAPSHOT" "$CHILD_PIDS"' EXIT
  ps -axo pid=,ppid=,command= > "$PROCESS_SNAPSHOT"
  grep -E 'Pivan\.app/Contents/MacOS/(Pivan|repohub-gui)|target/.*/(Pivan|repohub-gui)|target/(debug|release)/(Pivan|repohub-gui)|[ /]pi( |$)|screencapture' "$PROCESS_SNAPSHOT" | grep -v grep || true

  APP_PIDS=$(awk '/Pivan\.app\/Contents\/MacOS\/(Pivan|repohub-gui)|target\/.*\/(Pivan|repohub-gui)|target\/(debug|release)\/(Pivan|repohub-gui)/ { print $1 }' "$PROCESS_SNAPSHOT")
  if [ -n "$APP_PIDS" ]; then
    printf '%s\n' "running_process_trees_start"
    for app_pid in $APP_PIDS; do
      printf '%s\n' "process_tree_for_app_pid=$app_pid"
      awk -v pid="$app_pid" '$1 == pid { print }' "$PROCESS_SNAPSHOT" || true
      frontier="$app_pid"
      depth=0
      while [ -n "$frontier" ] && [ "$depth" -lt 6 ]; do
        : > "$CHILD_PIDS"
        for parent_pid in $frontier; do
          awk -v parent="$parent_pid" '$2 == parent { print; print $1 >> child_file }' child_file="$CHILD_PIDS" "$PROCESS_SNAPSHOT"
        done
        if [ -s "$CHILD_PIDS" ]; then
          frontier=$(sort -u "$CHILD_PIDS" | tr '\n' ' ')
        else
          frontier=""
        fi
        depth=$((depth + 1))
      done
    done
    printf '%s\n' "running_process_trees_end"
  fi
  rm -f "$PROCESS_SNAPSHOT" "$CHILD_PIDS"
  trap - EXIT
  printf '%s\n' "running_processes_end"
fi

if [ "$SHOW_GUIDANCE" -eq 1 ]; then
  cat <<'GUIDANCE'
Screen Recording guidance:
- If app_path is the default stable path, bundle_identifier is com.pivan.app,
  and TeamIdentifier is stable, do not ask the operator to re-add Pivan
  just because the script was rebuilt. Re-ask only after an actual screenshot
  denial/failure or a changed app path/signing identity.
- Task smoke screenshots should use scripts/capture_app_window.sh so the stable
  production Pivan app owns capture; dev builds are targets only.
- Target-bundle/raw-binary fallback launches have less durable TCC identity; use
  ./install-prod.sh and scripts/launch_prod_smoke_bridge.sh with PIVAN_PROD_APP_PATH
  for production screenshot smoke.
GUIDANCE
fi
