#!/usr/bin/env bash
# Create or verify a RepoHub GUI task-scoped source worktree from the harness root.
set -eu

TASK_INPUT=""
BRANCH=""
BASE_REF="origin/main"
HARNESS_ROOT=""
PRIMARY_REPO=""
WORKTREE_ROOT=""
DRY_RUN=0
CHECK_ONLY=0
NO_FETCH=0

usage() {
  cat <<'USAGE'
Usage:
  repos/repohub-gui/scripts/task_worktree.sh --task T228-some-task [options]
  repos/repohub-gui/scripts/task_worktree.sh T228-some-task [options]

Creates or verifies the canonical RepoHub GUI feature worktree:
  <harness-root>/repos/_worktrees/repohub-gui/<branch>

Defaults:
  branch: e0007-<task-slug> for TNNN task inputs
  base:   origin/main
  primary repo: <harness-root>/repos/repohub-gui

Options:
  --task <task-id-or-slug>      Task folder/id/slug used to derive the branch name
  --branch <branch>            Explicit feature branch/worktree name
  --base <ref>                 Base ref to create a new branch from (default: origin/main)
  --harness-root <path>        Harness/control workspace root
  --repo-path <path>           Canonical RepoHub GUI source clone (default: <root>/repos/repohub-gui)
  --worktree-root <path>       Worktree parent (default: <root>/repos/_worktrees/repohub-gui)
  --check                      Verify only; do not fetch or create a worktree
  --dry-run                    Print resolved paths and commands without touching git
  --no-fetch                   Skip git fetch before creating a new worktree
  -h, --help

This helper intentionally uses absolute worktree paths so git -C cannot place worktrees
under repos/repohub-gui/ by accident. Run scripts/prepare_worktree.sh inside the created
worktree before validation.
USAGE
}

info() { printf '==> %s\n' "$1"; }
warn() { printf 'WARN: %s\n' "$1" >&2; }
fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

abspath() {
  case "$1" in
    /*) path="$1" ;;
    *) path="$(pwd -P)/$1" ;;
  esac
  dir=$(dirname "$path")
  base=$(basename "$path")
  if [ -d "$dir" ]; then
    printf '%s/%s\n' "$(cd "$dir" && pwd -P)" "$base"
  else
    printf '%s\n' "$path"
  fi
}

find_harness_root() {
  start="$1"
  current="$start"
  while [ "$current" != "/" ]; do
    if [ -d "$current/epics" ] && [ -f "$current/CLAUDE.md" ] && [ -f "$current/README.md" ]; then
      printf '%s\n' "$current"
      return 0
    fi
    current=$(dirname "$current")
  done
  return 1
}

sanitize_branch_piece() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9._-]+/-/g; s/^-+//; s/-+$//; s/-+/-/g'
}

derive_branch() {
  value=$(sanitize_branch_piece "$1")
  case "$value" in
    e0007-t[0-9][0-9][0-9]*) printf '%s\n' "$value" ;;
    t[0-9][0-9][0-9]*) printf 'e0007-%s\n' "$value" ;;
    *) printf 'e0007-%s\n' "$value" ;;
  esac
}

while [ $# -gt 0 ]; do
  case "$1" in
    --task)
      [ $# -ge 2 ] || fail "--task requires a value"
      TASK_INPUT="$2"
      shift
      ;;
    --branch)
      [ $# -ge 2 ] || fail "--branch requires a value"
      BRANCH=$(sanitize_branch_piece "$2")
      shift
      ;;
    --base)
      [ $# -ge 2 ] || fail "--base requires a value"
      BASE_REF="$2"
      shift
      ;;
    --harness-root)
      [ $# -ge 2 ] || fail "--harness-root requires a value"
      HARNESS_ROOT=$(abspath "$2")
      shift
      ;;
    --repo-path)
      [ $# -ge 2 ] || fail "--repo-path requires a value"
      PRIMARY_REPO=$(abspath "$2")
      shift
      ;;
    --worktree-root)
      [ $# -ge 2 ] || fail "--worktree-root requires a value"
      WORKTREE_ROOT=$(abspath "$2")
      shift
      ;;
    --check)
      CHECK_ONLY=1
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --no-fetch)
      NO_FETCH=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$TASK_INPUT" ]; then
        fail "unexpected extra argument: $1"
      fi
      TASK_INPUT="$1"
      ;;
  esac
  shift
done

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
if [ -z "$HARNESS_ROOT" ] && [ -n "${KM_REPO_TASKS_ROOT:-}" ]; then
  HARNESS_ROOT=$(abspath "$KM_REPO_TASKS_ROOT")
fi
if [ -z "$HARNESS_ROOT" ]; then
  if HARNESS_ROOT=$(find_harness_root "$SCRIPT_DIR"); then
    :
  else
    fail "harness root could not be inferred; pass --harness-root /path/to/km-repo-tasks or set KM_REPO_TASKS_ROOT"
  fi
fi
[ -n "$PRIMARY_REPO" ] || PRIMARY_REPO="$HARNESS_ROOT/repos/repohub-gui"
[ -n "$WORKTREE_ROOT" ] || WORKTREE_ROOT="$HARNESS_ROOT/repos/_worktrees/repohub-gui"
PRIMARY_REPO=$(abspath "$PRIMARY_REPO")
WORKTREE_ROOT=$(abspath "$WORKTREE_ROOT")

if [ -z "$BRANCH" ]; then
  [ -n "$TASK_INPUT" ] || fail "provide --task or --branch"
  BRANCH=$(derive_branch "$TASK_INPUT")
fi
[ -n "$BRANCH" ] || fail "branch resolved to an empty value"
WORKTREE_PATH="$WORKTREE_ROOT/$BRANCH"

info "Harness root: $HARNESS_ROOT"
info "Primary repo: $PRIMARY_REPO"
info "Worktree root: $WORKTREE_ROOT"
info "Feature branch: $BRANCH"
info "Base ref: $BASE_REF"
info "Worktree path: $WORKTREE_PATH"

case "$WORKTREE_PATH/" in
  "$PRIMARY_REPO"/*)
    fail "resolved worktree path is inside the primary source repo; refusing: $WORKTREE_PATH"
    ;;
esac

if [ "$DRY_RUN" -eq 1 ]; then
  info "Dry run only; no git commands will be executed."
  if [ "$NO_FETCH" -eq 0 ] && [ "$CHECK_ONLY" -eq 0 ]; then
    printf 'Would run: git -C %s fetch origin main --prune\n' "$PRIMARY_REPO"
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    printf 'Would verify existing worktree: %s\n' "$WORKTREE_PATH"
  else
    printf 'Would run: mkdir -p %s\n' "$WORKTREE_ROOT"
    printf 'Would run: git -C %s worktree add -b %s %s %s\n' "$PRIMARY_REPO" "$BRANCH" "$WORKTREE_PATH" "$BASE_REF"
  fi
  printf '\nNext steps after create/reuse:\n'
  printf '  cd %s\n' "$WORKTREE_PATH"
  printf '  scripts/prepare_worktree.sh\n'
  printf '  Record branch=%s, base=%s, worktree=%s in the task trace/checklist.\n' "$BRANCH" "$BASE_REF" "$WORKTREE_PATH"
  printf '  Keep the primary checkout on main; commit only reviewed source deliverables on the feature branch.\n'
  exit 0
fi

[ -d "$PRIMARY_REPO/.git" ] || [ -f "$PRIMARY_REPO/.git" ] || fail "primary repo is not a git checkout: $PRIMARY_REPO"
if ! git -C "$PRIMARY_REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "primary repo is not a git work tree: $PRIMARY_REPO"
fi

primary_branch=$(git -C "$PRIMARY_REPO" branch --show-current 2>/dev/null || true)
[ "$primary_branch" = "main" ] || fail "primary checkout must be on main before creating task worktrees (current: ${primary_branch:-detached})"
if [ -n "$(git -C "$PRIMARY_REPO" status --porcelain)" ]; then
  fail "primary checkout has uncommitted changes; resolve them before creating/reusing a task worktree"
fi

if [ "$CHECK_ONLY" -eq 0 ] && [ "$NO_FETCH" -eq 0 ]; then
  info "Fetching origin main"
  git -C "$PRIMARY_REPO" fetch origin main --prune
fi

if ! git -C "$PRIMARY_REPO" rev-parse --verify "$BASE_REF^{commit}" >/dev/null 2>&1; then
  fail "base ref is missing or not a commit: $BASE_REF"
fi
base_sha=$(git -C "$PRIMARY_REPO" rev-parse --short "$BASE_REF^{commit}")

existing_branch_path=$(git -C "$PRIMARY_REPO" worktree list --porcelain | awk -v branch="refs/heads/$BRANCH" '
  /^worktree / { path = substr($0, 10) }
  /^branch / { if (substr($0, 8) == branch) { print path; exit } }
')

if [ -n "$existing_branch_path" ]; then
  if [ "$existing_branch_path" != "$WORKTREE_PATH" ]; then
    fail "branch $BRANCH is already checked out at $existing_branch_path; reuse it or choose a different branch"
  fi
fi

if [ -e "$WORKTREE_PATH" ]; then
  [ -d "$WORKTREE_PATH" ] || fail "worktree path exists but is not a directory: $WORKTREE_PATH"
  if ! git -C "$WORKTREE_PATH" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    fail "worktree path exists but is not a git work tree: $WORKTREE_PATH"
  fi
  actual_branch=$(git -C "$WORKTREE_PATH" branch --show-current 2>/dev/null || true)
  [ "$actual_branch" = "$BRANCH" ] || fail "existing worktree branch mismatch: expected $BRANCH, got ${actual_branch:-detached}"
  if [ "$CHECK_ONLY" -eq 1 ] && [ -n "$(git -C "$WORKTREE_PATH" status --porcelain)" ]; then
    fail "existing worktree has uncommitted changes: $WORKTREE_PATH"
  fi
  info "Reusing existing worktree on $BRANCH"
else
  [ "$CHECK_ONLY" -eq 0 ] || fail "worktree does not exist: $WORKTREE_PATH"
  mkdir -p "$WORKTREE_ROOT"
  if git -C "$PRIMARY_REPO" show-ref --verify --quiet "refs/heads/$BRANCH"; then
    info "Adding existing local branch to canonical worktree path"
    git -C "$PRIMARY_REPO" worktree add "$WORKTREE_PATH" "$BRANCH"
  else
    info "Creating task worktree from $BASE_REF ($base_sha)"
    git -C "$PRIMARY_REPO" worktree add -b "$BRANCH" "$WORKTREE_PATH" "$BASE_REF"
  fi
fi

head_sha=$(git -C "$WORKTREE_PATH" rev-parse --short HEAD)
status_line=$(git -C "$WORKTREE_PATH" status --short --branch | head -1)

cat <<READY

RepoHub GUI task worktree ready.
  Branch:        $BRANCH
  Base:          $BASE_REF ($base_sha)
  Worktree:      $WORKTREE_PATH
  HEAD:          $head_sha
  Status:        $status_line
  Primary repo:  $PRIMARY_REPO (branch: $primary_branch, clean)

Next steps:
  cd "$WORKTREE_PATH"
  scripts/prepare_worktree.sh
  Record branch/base/worktree in the task trace and checklist.
  Keep the primary checkout on main.
  Commit only reviewed RepoHub GUI source/docs/script deliverables on $BRANCH.
READY
