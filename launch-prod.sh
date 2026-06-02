#!/bin/bash
# Launch RepoHub GUI production build from the macOS app bundle.
cd "$(dirname "$0")"
APP="$(pwd)/src-tauri/target/release/bundle/macos/RepoHub GUI.app"
BINARY="$(pwd)/src-tauri/target/release/repohub-gui"

if [ -d "$APP" ]; then
  echo "🚀 Launching RepoHub GUI.app (production)..."
  open -n "$APP"
  echo "📦 App: $APP"
  echo '⚠️  To stop: pkill -f "RepoHub GUI.app/Contents/MacOS/repohub-gui"'
  exit 0
fi

if [ ! -f "$BINARY" ]; then
  echo "❌ Production app not found: $APP"
  echo "❌ Production binary not found: $BINARY"
  echo "   Run ./build-prod.sh first"
  exit 1
fi

echo "⚠️  App bundle not found; launching raw release binary fallback..."
nohup "$BINARY" > /tmp/repohub-gui-prod.log 2>&1 &
echo "📖 Logs: tail -f /tmp/repohub-gui-prod.log"
echo "⚠️  To stop: pkill -f repohub-gui"
