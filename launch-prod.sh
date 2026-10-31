#!/bin/bash
# Launch Pivan production build from a stable macOS app bundle path.
cd "$(dirname "$0")"

APP_NAME="Pivan.app"
INSTALLED_APP="${PIVAN_PROD_APP_PATH:-$HOME/Applications/$APP_NAME}"
TARGET_APP="$(pwd)/src-tauri/target/release/bundle/macos/$APP_NAME"
BINARY="$(pwd)/src-tauri/target/release/Pivan"
DRY_RUN="${PIVAN_DRY_RUN:-0}"
LOG_FILE="${PIVAN_PROD_LOG:-/tmp/pivan-prod.log}"

find_harness_root() {
  current="$1"
  while [ "$current" != "/" ]; do
    if [ -d "$current/epics" ] && [ -f "$current/README.md" ] && [ -d "$current/scripts" ] && { [ -f "$current/AGENTS.md" ] || [ -f "$current/CLAUDE.md" ]; } && { [ -d "$current/scripts/agent" ] || [ -d "$current/.claude/commands" ] || [ -f "$current/scripts/rh-checklist.py" ]; }; then
      printf '%s\n' "$current"
      return 0
    fi
    current=$(dirname "$current")
  done
  return 1
}

if [ -z "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  if PIVAN_WORKSPACE_ROOT=$(find_harness_root "$(pwd -P)"); then
    export PIVAN_WORKSPACE_ROOT
  else
    echo "PIVAN_WORKSPACE_ROOT is not set and the harness root could not be inferred; export PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace" >&2
    exit 1
  fi
fi

app_binary_for() {
  app_path="$1"
  executable=""
  if [ -f "$app_path/Contents/Info.plist" ]; then
    executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app_path/Contents/Info.plist" 2>/dev/null || true)
  fi
  if [ -z "$executable" ]; then
    executable="Pivan"
  fi
  printf '%s/Contents/MacOS/%s\n' "$app_path" "$executable"
}

launch_app() {
  app_path="$1"
  label="$2"
  app_binary=$(app_binary_for "$app_path")
  echo "🚀 Requesting Pivan.app production admission ($label); an existing production owner will refuse a second runtime..."
  if [ -x "scripts/prod_app_identity.sh" ]; then
    scripts/prod_app_identity.sh --app "$app_path" --no-processes || true
  fi
  if [ ! -x "$app_binary" ]; then
    echo "❌ App binary not executable: $app_binary" >&2
    exit 1
  fi
  if [ "$DRY_RUN" = "1" ]; then
    echo "🧪 Dry run: PIVAN_WORKSPACE_ROOT=$PIVAN_WORKSPACE_ROOT nohup $app_binary > $LOG_FILE 2>&1 &"
    return
  fi
  # Launch the binary inside the stable .app directly instead of using `open`.
  # The direct child process inherits PIVAN_WORKSPACE_ROOT and the production
  # capture endpoint environment, and app-owned screencapture keeps the stable
  # bundle path/signing identity that macOS TCC grants Screen Recording to.
  nohup "$app_binary" > "$LOG_FILE" 2>&1 &
  pid=$!
  echo "📦 App: $app_path"
  echo "⚙️  Binary: $app_binary"
  echo "🧩 PID: $pid"
  echo "📁 Harness root: $PIVAN_WORKSPACE_ROOT"
  echo "📖 Logs: tail -f $LOG_FILE"
  echo "⚠️  Stop only PID $pid after verifying its app/birth identity; name-wide cleanup can kill other instances."
}

if [ -d "$INSTALLED_APP" ]; then
  launch_app "$INSTALLED_APP" "installed stable path"
  exit 0
fi

if [ -d "$TARGET_APP" ]; then
  echo "⚠️  Stable installed app not found: $INSTALLED_APP"
  echo "   Target-bundle fallback can launch the app, but Screen Recording/TCC identity may be less durable."
  echo "   Preferred production screenshot setup: ./install-prod.sh"
  launch_app "$TARGET_APP" "target bundle fallback"
  exit 0
fi

if [ ! -f "$BINARY" ]; then
  echo "❌ Installed app not found: $INSTALLED_APP"
  echo "❌ Target app not found: $TARGET_APP"
  echo "❌ Production binary not found: $BINARY"
  echo "   Run ./install-prod.sh or ./build-prod.sh first"
  exit 1
fi

echo "⚠️  App bundle not found; requesting production singleton admission with raw release binary fallback..."
echo "   Raw binary fallback is not the stable Screen Recording/TCC path; use ./install-prod.sh for production-owned screenshot smoke."
if [ "$DRY_RUN" = "1" ]; then
  echo "🧪 Dry run: nohup $BINARY > $LOG_FILE 2>&1 &"
  exit 0
fi
nohup "$BINARY" > "$LOG_FILE" 2>&1 &
pid=$!
echo "🧩 PID: $pid"
echo "📖 Logs: tail -f $LOG_FILE"
echo "⚠️  Stop only PID $pid after verifying its app/birth identity; name-wide cleanup can kill other instances."
