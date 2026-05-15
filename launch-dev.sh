#!/bin/bash
cd "$(dirname "$0")"
PATH="$PATH:/Users/eyeone/.cargo/bin" npm run tauri dev > /tmp/repohub-gui-dev.log 2>&1 &
echo "🚀 RepoHub GUI launching..."
echo "📖 Logs: tail -f /tmp/repohub-gui-dev.log"
echo "⚠️  To stop: pkill -f repohub-gui && pkill -f tauri"
