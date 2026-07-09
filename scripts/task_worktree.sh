#!/usr/bin/env bash
# Create or verify a Pivan task-scoped source worktree from the harness root.
set -eu

TASK_INPUT=""
BRANCH=""
BASE_REF="origin/main"
HARNESS_ROOT=""
PRIMARY_REPO=""
WORKTREE_ROOT=""
WORKTREE_ROOT_EXPLICIT=0
APP_WORKTREES_ROOT=""
DRY_RUN=0
CHECK_ONLY=0
NO_FETCH=0
LEFTOVER_MODE=""

usage() {
  cat <<'USAGE'
Usage:
  repos/repohub-gui/scripts/task_worktree.sh --task T228-some-task [options]
  repos/repohub-gui/scripts/task_worktree.sh T228-some-task [options]
  repos/repohub-gui/scripts/task_worktree.sh --list-leftovers [options]
  repos/repohub-gui/scripts/task_worktree.sh --delete-leftovers [options]

Creates or verifies the canonical Pivan feature worktree:
  ~/Library/Application Support/com.pivan.app/worktrees/repohub-gui/<branch>

The helper creates .metadata_never_index at the app-owned worktrees root and
repo worktree parent before allocating a default worktree. Existing legacy
<harness-root>/repos/_worktrees/repohub-gui worktrees remain supported for
explicit --worktree-root and cleanup compatibility.

Lists or explicitly removes stale leftover directories under the worktree root:
  direct-child directories that are not registered git worktrees and have no .git

Defaults:
  branch: e0007-<task-slug> for TNNN task inputs
  base:   origin/main
  primary repo: <harness-root>/repos/repohub-gui

Options:
  --task <task-id-or-slug>      Task folder/id/slug used to derive the branch name
  --branch <branch>            Explicit feature branch/worktree name
  --base <ref>                 Base ref to create a new branch from (default: origin/main)
  --harness-root <path>        Harness/control workspace root
  --repo-path <path>           Canonical Pivan source clone (default: <root>/repos/repohub-gui)
  --worktree-root <path>       Worktree parent override (default: ~/Library/Application Support/com.pivan.app/worktrees/repohub-gui)
  --check                      Verify only; do not fetch or create a worktree
  --list-leftovers             List stale no-.git direct-child leftovers; do not delete
  --delete-leftovers           Explicitly delete eligible stale no-.git direct-child leftovers
  --dry-run                    Print resolved paths/commands or deletion candidates without touching git/files
  --no-fetch                   Skip git fetch before creating a new worktree
  -h, --help

This helper intentionally uses absolute worktree paths so git -C cannot place worktrees
under repos/repohub-gui/ by accident. Run scripts/prepare_worktree.sh inside the created
worktree before validation. Leftover cleanup never removes registered worktrees or any
direct child containing a .git file/directory.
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
    if [ -d "$current/epics" ] && [ -f "$current/README.md" ] && [ -d "$current/scripts" ] && [ -f "$current/AGENTS.md" ] && { [ -d "$current/scripts/agent" ] || [ -d "$current/.agents/commands" ] || [ -f "$current/scripts/rh-checklist.py" ]; }; then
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

resolve_existing_dir() {
  (cd "$1" && pwd -P)
}

app_worktrees_root() {
  if [ -n "${PIVAN_WORKTREE_ROOT:-}" ]; then
    abspath "$PIVAN_WORKTREE_ROOT"
    return 0
  fi
  [ -n "${HOME:-}" ] || fail "HOME is required to resolve the default Application Support worktree root; pass --worktree-root to override"
  printf '%s\n' "$HOME/Library/Application Support/com.pivan.app/worktrees"
}

ensure_spotlight_marker() {
  marker_root="$1"
  mkdir -p "$marker_root"
  : > "$marker_root/.metadata_never_index"
}

run_leftover_cleanup() {
  mode="$1"

  [ -d "$PRIMARY_REPO/.git" ] || [ -f "$PRIMARY_REPO/.git" ] || fail "primary repo is not a git checkout: $PRIMARY_REPO"
  if ! git -C "$PRIMARY_REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    fail "primary repo is not a git work tree: $PRIMARY_REPO"
  fi

  info "Pivan worktree leftover scan"
  info "Primary repo: $PRIMARY_REPO"
  info "Worktree root: $WORKTREE_ROOT"

  if [ ! -d "$WORKTREE_ROOT" ]; then
    printf 'SUMMARY preserved=0 leftovers=0 deleted=0 skipped=0\n'
    return 0
  fi

  root_real=$(resolve_existing_dir "$WORKTREE_ROOT")
  registered_file=$(mktemp "${TMPDIR:-/tmp}/repohub-registered-worktrees.XXXXXX")
  eligible_file=$(mktemp "${TMPDIR:-/tmp}/repohub-leftover-worktrees.XXXXXX")
  trap 'rm -f "$registered_file" "$eligible_file"' EXIT

  git -C "$PRIMARY_REPO" worktree list --porcelain | awk '/^worktree / { print substr($0, 10) }' | while IFS= read -r registered_path; do
    if [ -d "$registered_path" ]; then
      resolve_existing_dir "$registered_path"
    else
      printf '%s\n' "$registered_path"
    fi
  done > "$registered_file"

  registered_count=$(wc -l < "$registered_file" | tr -d ' ')
  info "Registered worktrees: $registered_count"

  preserved=0
  leftovers=0
  deleted=0
  skipped=0
  ambiguous=0

  for child in "$WORKTREE_ROOT"/*; do
    [ -e "$child" ] || continue
    name=$(basename "$child")

    if [ ! -d "$child" ]; then
      printf 'SKIP not-directory: %s\n' "$name"
      skipped=$((skipped + 1))
      continue
    fi

    if [ -L "$child" ]; then
      printf 'SKIP ambiguous-symlink: %s\n' "$name"
      skipped=$((skipped + 1))
      ambiguous=$((ambiguous + 1))
      continue
    fi

    child_real=$(resolve_existing_dir "$child")
    case "$child_real/" in
      "$root_real"/*) : ;;
      *)
        printf 'SKIP outside-root: %s -> %s\n' "$name" "$child_real"
        skipped=$((skipped + 1))
        ambiguous=$((ambiguous + 1))
        continue
        ;;
    esac

    if grep -Fx -- "$child_real" "$registered_file" >/dev/null 2>&1; then
      printf 'PRESERVE registered: %s\n' "$name"
      preserved=$((preserved + 1))
      continue
    fi

    if [ -e "$child/.git" ]; then
      printf 'PRESERVE has-git: %s\n' "$name"
      preserved=$((preserved + 1))
      continue
    fi

    printf '%s\n' "$child" >> "$eligible_file"
    printf 'LEFTOVER no-git: %s\n' "$name"
    leftovers=$((leftovers + 1))
  done

  if [ "$mode" = "delete" ] && [ "$DRY_RUN" -eq 0 ] && [ "$ambiguous" -gt 0 ]; then
    fail "ambiguous worktree-root children were found; refusing deletion"
  fi

  if [ "$mode" = "delete" ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
      info "Dry run only; no leftover directories will be deleted."
    else
      while IFS= read -r leftover_path; do
        [ -n "$leftover_path" ] || continue
        rm -rf -- "$leftover_path"
        printf 'DELETE leftover: %s\n' "$(basename "$leftover_path")"
        deleted=$((deleted + 1))
      done < "$eligible_file"
    fi
  fi

  printf 'SUMMARY preserved=%s leftovers=%s deleted=%s skipped=%s\n' "$preserved" "$leftovers" "$deleted" "$skipped"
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
      WORKTREE_ROOT_EXPLICIT=1
      shift
      ;;
    --check)
      CHECK_ONLY=1
      ;;
    --list-leftovers)
      [ -z "$LEFTOVER_MODE" ] || fail "choose only one leftover cleanup mode"
      LEFTOVER_MODE="list"
      ;;
    --delete-leftovers)
      [ -z "$LEFTOVER_MODE" ] || fail "choose only one leftover cleanup mode"
      LEFTOVER_MODE="delete"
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
if [ -z "$WORKTREE_ROOT" ]; then
  APP_WORKTREES_ROOT=$(app_worktrees_root)
  WORKTREE_ROOT="$APP_WORKTREES_ROOT/repohub-gui"
fi
PRIMARY_REPO=$(abspath "$PRIMARY_REPO")
WORKTREE_ROOT=$(abspath "$WORKTREE_ROOT")

if [ -n "$LEFTOVER_MODE" ]; then
  run_leftover_cleanup "$LEFTOVER_MODE"
  exit 0
fi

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
    if [ "$WORKTREE_ROOT_EXPLICIT" -eq 0 ]; then
      printf 'Would ensure Spotlight marker: %s\n' "$APP_WORKTREES_ROOT/.metadata_never_index"
      printf 'Would ensure Spotlight marker: %s\n' "$WORKTREE_ROOT/.metadata_never_index"
    fi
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

if [ "$CHECK_ONLY" -eq 0 ] && [ "$WORKTREE_ROOT_EXPLICIT" -eq 0 ]; then
  ensure_spotlight_marker "$APP_WORKTREES_ROOT"
  ensure_spotlight_marker "$WORKTREE_ROOT"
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

Pivan task worktree ready.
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
  Commit only reviewed Pivan source/docs/script deliverables on $BRANCH.
READY
