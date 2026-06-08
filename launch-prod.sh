#!/bin/bash
# Launch RepoHub GUI production build from a stable macOS app bundle path.
cd "$(dirname "$0")"

APP_NAME="RepoHub GUI.app"
INSTALLED_APP="${REPOHUB_PROD_APP_PATH:-$HOME/Applications/$APP_NAME}"
TARGET_APP="$(pwd)/src-tauri/target/release/bundle/macos/$APP_NAME"
BINARY="$(pwd)/src-tauri/target/release/repohub-gui"
DRY_RUN="${REPOHUB_DRY_RUN:-0}"

if [ -z "${KM_REPO_TASKS_ROOT:-}" ]; then
  export KM_REPO_TASKS_ROOT="$HOME/IdeaProjects/km-repo-tasks"
fi

launch_app() {
  app_path="$1"
  label="$2"
  echo "🚀 Launching RepoHub GUI.app (production, $label)..."
  if [ -x "scripts/prod_app_identity.sh" ]; then
    scripts/prod_app_identity.sh --app "$app_path" --no-processes || true
  fi
  if [ "$DRY_RUN" = "1" ]; then
    echo "🧪 Dry run: open -n $app_path"
    return
  fi
  open -n "$app_path"
  echo "📦 App: $app_path"
  echo "📁 Harness root: $KM_REPO_TASKS_ROOT"
  echo '⚠️  To stop: pkill -f "RepoHub GUI.app/Contents/MacOS/repohub-gui"'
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

echo "⚠️  App bundle not found; launching raw release binary fallback..."
echo "   Raw binary fallback is not the stable Screen Recording/TCC path; use ./install-prod.sh for production Pi RPC screenshot smoke."
if [ "$DRY_RUN" = "1" ]; then
  echo "🧪 Dry run: nohup $BINARY > /tmp/repohub-gui-prod.log 2>&1 &"
  exit 0
fi
nohup "$BINARY" > /tmp/repohub-gui-prod.log 2>&1 &
echo "📖 Logs: tail -f /tmp/repohub-gui-prod.log"
echo "⚠️  To stop: pkill -f repohub-gui"
