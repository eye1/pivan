#!/bin/bash
# Tail the latest RepoHub state log file.
# Usage: ./scripts/repohub-state-tail.sh [N]   (default: last 200 lines)
#
# The log only exists in dev builds — empty or missing in production.
# Workspace root is detected from cwd (must be a km-repo-tasks workspace).

set -euo pipefail

WS_ROOT="$(pwd)"
while [ "$WS_ROOT" != "/" ]; do
  if [ -d "$WS_ROOT/epics" ] && [ -f "$WS_ROOT/README.md" ] && [ -d "$WS_ROOT/scripts" ] && { [ -f "$WS_ROOT/AGENTS.md" ] || [ -f "$WS_ROOT/CLAUDE.md" ]; } && { [ -d "$WS_ROOT/scripts/agent" ] || [ -d "$WS_ROOT/.claude/commands" ] || [ -f "$WS_ROOT/scripts/rh-checklist.py" ]; }; then
    break
  fi
  WS_ROOT="$(dirname "$WS_ROOT")"
done

LOG_DIR="$WS_ROOT/.repohub-gui-state-log"
LINES="${1:-200}"

if [ ! -d "$LOG_DIR" ]; then
  echo "No state log directory found at $LOG_DIR"
  echo "(State log is only created in dev builds — release builds are no-op.)"
  exit 0
fi

TODAY="$(date +%F)"
LATEST="$(ls -t "$LOG_DIR/${TODAY}.jsonl" 2>/dev/null | head -1)"

if [ -z "$LATEST" ]; then
  echo "No log file for today ($TODAY) at $LOG_DIR"
  exit 0
fi

tail -n "$LINES" "$LATEST"
