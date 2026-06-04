#!/bin/bash
cd "$(dirname "$0")"

if [ -z "${KM_REPO_TASKS_ROOT:-}" ]; then
  export KM_REPO_TASKS_ROOT="$HOME/IdeaProjects/km-repo-tasks"
fi

export PATH="$PATH:/Users/eyeone/.cargo/bin"

KM_REPO_TASKS_ROOT="$KM_REPO_TASKS_ROOT" npm run tauri dev > /tmp/repohub-gui-dev.log 2>&1 &
echo "🚀 RepoHub GUI launching..."
echo "📁 Harness root: $KM_REPO_TASKS_ROOT"
echo "📖 Logs: tail -f /tmp/repohub-gui-dev.log"
echo '⚠️  To stop dev only: pkill -f "tauri dev"'
