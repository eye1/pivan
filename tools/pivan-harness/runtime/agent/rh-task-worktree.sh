#!/usr/bin/env bash
set -eu
original_args=("$@")

TASK_INPUT=""
BRANCH=""
BASE_REF="origin/main"
HARNESS_ROOT=""
PRIMARY_REPO=""
REPO_NAME=""
REPOSITORIES_ROOT=""
WORKTREE_ROOT=""
ALLOW_DIRTY_PRIMARY=0
RUNTIME_ROOT=$(cd "$(dirname "$0")/.." && pwd -P)
PATH_RESOLVER="$RUNTIME_ROOT/worktree_paths.py"
REPOSITORY_PATH_RESOLVER="$RUNTIME_ROOT/repository_paths.py"

usage() {
  cat <<'USAGE'
Usage (internal helper of pivan-harness task-source-setup; not a public command):
  rh-task-worktree.sh --harness-root <workspace> --repo <name> --task <task-path> [options]

Creates or verifies a canonical Pivan feature worktree:
  <root>/<normalized-repo>/<normalized-task-or-branch>

The macOS default root is:
  ~/Library/Application Support/com.pivan.app/worktrees

PIVAN_WORKTREE_ROOT overrides the global root.

Options:
  --repo <name>                Workspace-catalog repository name
  --repo-path <path>           Explicit canonical source clone (strongest override)
  --task <task-path-or-id>     Canonical task path (preferred), or unambiguous selector
  --branch <branch>            Explicit Git branch; path segment is normalized collision-safely
  --base <ref>                 Base ref for a new branch (default: origin/main)
  --harness-root <path>        Required harness/control workspace root
  --allow-dirty-primary        Explicitly accept classified unrelated tracked dirt (not conflicts/unsafe paths)
  -h, --help

Primary clones default to PIVAN_REPOSITORIES_ROOT/<normalized-repo>, or
~/Library/Application Support/com.pivan.app/repositories/<normalized-repo>.
Unrelated untracked files, exact existing task-state paths and generated-only summary
changes are automatically preserved; arbitrary tracked edits require explicit resolution.
The feature checkout uses the committed --base, never primary dirt. Conflicts, ongoing
Git operations, branch/target/ownership and write-root safety remain independent gates.
Absolute paths are always passed to git worktree. This helper does not dispose of worktrees.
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

normalize_path_segment() {
  [ -f "$PATH_RESOLVER" ] || fail "canonical path resolver is unavailable: $PATH_RESOLVER"
  python3 "$PATH_RESOLVER" segment "$1"
}

app_worktrees_root() {
  [ -f "$PATH_RESOLVER" ] || fail "canonical path resolver is unavailable: $PATH_RESOLVER"
  python3 "$PATH_RESOLVER" root
}

app_repositories_root() {
  [ -f "$REPOSITORY_PATH_RESOLVER" ] || fail "canonical repository path resolver is unavailable: $REPOSITORY_PATH_RESOLVER"
  python3 "$REPOSITORY_PATH_RESOLVER" root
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
      BRANCH="$2"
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
    --repo)
      [ $# -ge 2 ] || fail "--repo requires a value"
      REPO_NAME="$2"
      shift
      ;;
    --repo-path)
      [ $# -ge 2 ] || fail "--repo-path requires a value"
      PRIMARY_REPO=$(abspath "$2")
      shift
      ;;
    --allow-dirty-primary)
      ALLOW_DIRTY_PRIMARY=1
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
      fail "unexpected argument: $1"
      ;;
  esac
  shift
done

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
[ -n "$HARNESS_ROOT" ] || fail "provide --harness-root /path/to/workspace"
if ! python3 "$SCRIPT_DIR/task_resource_fence.py" check "$HARNESS_ROOT"; then
  exec python3 "$SCRIPT_DIR/task_resource_fence.py" run "$HARNESS_ROOT" /bin/bash "$0" "${original_args[@]}"
fi

if [ -z "$REPO_NAME" ] && [ -n "$PRIMARY_REPO" ]; then
  REPO_NAME=$(basename "$PRIMARY_REPO")
fi
[ -n "$REPO_NAME" ] || fail "provide --repo or --repo-path"
REPO_NAME=${REPO_NAME%.git}
REPO_SEGMENT=$(normalize_path_segment "$REPO_NAME")
if [ -z "$PRIMARY_REPO" ]; then
  REPOSITORIES_ROOT=$(app_repositories_root)
  PRIMARY_REPO="$REPOSITORIES_ROOT/$REPO_SEGMENT"
fi
APP_WORKTREES_ROOT=$(app_worktrees_root)
WORKTREE_ROOT="$APP_WORKTREES_ROOT/$REPO_SEGMENT"
PRIMARY_REPO=$(abspath "$PRIMARY_REPO")
WORKTREE_ROOT=$(abspath "$WORKTREE_ROOT")
APP_WORKTREES_ROOT=$(abspath "$APP_WORKTREES_ROOT")

if [ -z "$BRANCH" ]; then
  [ -n "$TASK_INPUT" ] || fail "provide --task or --branch"
  case "${TASK_INPUT##*/}" in
    T0000|T0000-*) fail "invalid task ID: use T0001-T9999" ;;
    T[0-9][0-9][0-9][0-9]|T[0-9][0-9][0-9][0-9]-*) ;;
    T*|t[0-9]*) fail "invalid task ID: use T0001-T9999; existing branch names belong in --branch" ;;
  esac
fi
identity_args=(--workspace "$HARNESS_ROOT" --selector "$TASK_INPUT" --context "${PIVAN_TASK_PATH:-}"
  --repo "$REPO_NAME" --primary "$PRIMARY_REPO" --explicit "$BRANCH")
resolved_identity=$(python3 "$SCRIPT_DIR/task_source_identity.py" "${identity_args[@]}") || exit 1
owner_task=${resolved_identity%%$'\n'*}
BRANCH=${resolved_identity#*$'\n'}
[ -n "$BRANCH" ] || fail "branch resolved to an empty value"
if ! git check-ref-format --branch "$BRANCH" >/dev/null 2>&1; then
  fail "invalid Git branch name: $BRANCH"
fi
WORKTREE_SEGMENT=$(normalize_path_segment "$BRANCH")
WORKTREE_PATH="$WORKTREE_ROOT/$WORKTREE_SEGMENT"

info "Harness root: $HARNESS_ROOT"
info "Repository: $REPO_NAME (segment: $REPO_SEGMENT)"
info "Primary repo: $PRIMARY_REPO"
info "Repositories root: ${REPOSITORIES_ROOT:-explicit-repo-path}"
info "Canonical root: $APP_WORKTREES_ROOT"
info "Worktree root: $WORKTREE_ROOT"
info "Feature branch: $BRANCH"
info "Path segment: $WORKTREE_SEGMENT"
info "Base ref: $BASE_REF"
info "Worktree path: $WORKTREE_PATH"

case "$WORKTREE_PATH/" in
  "$PRIMARY_REPO"/*)
    fail "resolved worktree path is inside the primary source repo; refusing: $WORKTREE_PATH"
    ;;
esac

FETCH_BRANCH=""
case "$BASE_REF" in
  origin/*) FETCH_BRANCH=${BASE_REF#origin/} ;;
esac
EXPECTED_PRIMARY_BRANCH=${FETCH_BRANCH:-main}

[ -d "$PRIMARY_REPO/.git" ] || [ -f "$PRIMARY_REPO/.git" ] || fail "primary repo is not a git checkout: $PRIMARY_REPO"
if ! git -C "$PRIMARY_REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "primary repo is not a git work tree: $PRIMARY_REPO"
fi

primary_branch=$(git -C "$PRIMARY_REPO" branch --show-current 2>/dev/null || true)
[ "$primary_branch" = "$EXPECTED_PRIMARY_BRANCH" ] || fail "primary checkout must be on $EXPECTED_PRIMARY_BRANCH before creating task worktrees (current: ${primary_branch:-detached})"
preflight_args=(--primary "$PRIMARY_REPO" --target "$WORKTREE_PATH")
preflight_args+=(--write-root "$APP_WORKTREES_ROOT" --write-root "$WORKTREE_ROOT")
if [ "$ALLOW_DIRTY_PRIMARY" -eq 1 ]; then
  preflight_args+=(--allow-dirty-primary)
fi
primary_status=$(python3 "$SCRIPT_DIR/task_worktree_preflight.py" "${preflight_args[@]}") || exit 1

if [ -n "$FETCH_BRANCH" ]; then
  info "Fetching origin $FETCH_BRANCH"
  git -C "$PRIMARY_REPO" fetch origin "$FETCH_BRANCH" --prune
else
  info "Fetching origin"
  git -C "$PRIMARY_REPO" fetch origin --prune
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
  if [ ! -e "$existing_branch_path" ]; then
    fail "absent worktree registration remains for $BRANCH at $existing_branch_path; preserve it and reconcile through the exact absent-registration owner before retrying setup (no prune or force checkout)"
  fi
  if [ "$existing_branch_path" != "$WORKTREE_PATH" ]; then
    fail "branch $BRANCH is already checked out at $existing_branch_path; reuse it or choose a different branch"
  fi
fi

worktree_created=no
if [ -e "$WORKTREE_PATH" ]; then
  [ -d "$WORKTREE_PATH" ] || fail "worktree path exists but is not a directory: $WORKTREE_PATH"
  if ! git -C "$WORKTREE_PATH" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    fail "worktree path exists but is not a git work tree: $WORKTREE_PATH"
  fi
  actual_branch=$(git -C "$WORKTREE_PATH" branch --show-current 2>/dev/null || true)
  [ "$actual_branch" = "$BRANCH" ] || fail "existing worktree branch mismatch: expected $BRANCH, got ${actual_branch:-detached}"
  info "Reusing existing worktree on $BRANCH"
else
  mkdir -p "$WORKTREE_ROOT"
  start_point=$(python3 "$SCRIPT_DIR/task_source_restore.py" "$PRIMARY_REPO" "$HARNESS_ROOT" "$owner_task" "$REPO_NAME" "$BRANCH" "$BASE_REF") || exit 1
  if git -C "$PRIMARY_REPO" show-ref --verify --quiet "refs/heads/$BRANCH"; then
    info "Adding existing local branch to canonical worktree path"
    git -C "$PRIMARY_REPO" worktree add "$WORKTREE_PATH" "$BRANCH"
  else
    info "Creating task worktree from verified start point $start_point (base: $BASE_REF)"
    git -C "$PRIMARY_REPO" worktree add -b "$BRANCH" "$WORKTREE_PATH" "$start_point"
  fi
  worktree_created=yes
fi

python3 "$SCRIPT_DIR/task_worktree_owner.py" "$WORKTREE_PATH" "$HARNESS_ROOT" "$owner_task" "$worktree_created"

head_sha=$(git -C "$WORKTREE_PATH" rev-parse --short HEAD)
status_line=$(git -C "$WORKTREE_PATH" status --short --branch | head -1)

cat <<READY

Pivan task worktree ready.
  Branch:        $BRANCH
  Base:          $BASE_REF ($base_sha)
  Worktree:      $WORKTREE_PATH
  Created:       $worktree_created
  HEAD:          $head_sha
  Status:        $status_line
  Primary repo:  $PRIMARY_REPO (branch: $primary_branch, $primary_status)

Next steps:
  cd "$WORKTREE_PATH"
  Review repository-local development/setup instructions before validation.
  Record branch/base/worktree in the task trace and checklist.
  Keep the primary checkout on main.
  Commit only reviewed Pivan source/docs/script deliverables on $BRANCH.
READY
