#!/bin/bash
# Refuse to replace launchers that are not owned by Pivan.
# Bash 3.2 compatible.
set -eu

LAUNCHER="${1:-/usr/local/bin/pivan-harness}"
if [ -e "$LAUNCHER" ] || [ -L "$LAUNCHER" ]; then
  if ! grep -Fq 'PIVAN-HARNESS-LAUNCHER' "$LAUNCHER" 2>/dev/null; then
    echo "Pivan harness launcher collision: refusing to replace non-Pivan path $LAUNCHER" >&2
    echo "Move or remove that path explicitly, then rerun Install Pivan.pkg." >&2
    exit 1
  fi
fi
