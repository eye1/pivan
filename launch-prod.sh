#!/bin/bash
# Launch RepoHub GUI production build
# Runs the raw binary (not .app) to avoid macOS 26 AEOpenDocuments crash
cd "$(dirname "$0")"
BINARY="$(pwd)/src-tauri/target/release/repohub-gui"

if [ ! -f "$BINARY" ]; then
  echo "❌ Production binary not found: $BINARY"
  echo "   Run ./build-prod.sh first"
  exit 1
fi

echo "🚀 Launching RepoHub GUI (production)..."
nohup "$BINARY" > /tmp/repohub-gui-prod.log 2>&1 &
echo "📖 Logs: tail -f /tmp/repohub-gui-prod.log"
echo "⚠️  To stop: pkill -f repohub-gui"
