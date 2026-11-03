#!/usr/bin/env bash
# Repo-local compatibility wrapper for the canonical installed Pivan worktree helper.
set -eu

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
REPO_ROOT=$(cd "$SCRIPT_DIR/.." && pwd -P)
RUNTIME_HELPER="$REPO_ROOT/tools/pivan-harness/runtime/agent/rh-task-worktree.sh"

if [ ! -x "$RUNTIME_HELPER" ]; then
  printf 'ERROR: canonical task worktree helper is unavailable: %s\n' "$RUNTIME_HELPER" >&2
  exit 1
fi

# Historical unbound compatibility only, never evidence that a task is in E0007.
export PIVAN_TASK_WORKTREE_DEFAULT_PREFIX=e0007-
exec /bin/bash "$RUNTIME_HELPER" --repo pivan "$@"
