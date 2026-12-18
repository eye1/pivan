#!/usr/bin/env bash
set -eu
original_args=("$@")

TASK_INPUT=""
BRANCH=""
BRANCH_PREFIX=""
BRANCH_PREFIX_EXPLICIT=0
BASE_REF="origin/main"
EXPECTED_PRIMARY_BRANCH=""
HARNESS_ROOT=""
PRIMARY_REPO=""
REPO_NAME=""
REPOSITORIES_ROOT=""
WORKTREE_ROOT=""
APP_WORKTREES_ROOT=""
APP_ROOT_EXPLICIT=0
DRY_RUN=0
CHECK_ONLY=0
NO_FETCH=0
PINNED_BASE=""
EXPECTED_ORIGIN=""
ALLOW_DIRTY_PRIMARY=0
LEFTOVER_MODE=""
RUNTIME_ROOT=$(cd "$(dirname "$0")/.." && pwd -P)
PATH_RESOLVER="$RUNTIME_ROOT/worktree_paths.py"
REPOSITORY_PATH_RESOLVER="$RUNTIME_ROOT/repository_paths.py"

usage() {
  cat <<'USAGE'
Usage (internal helper of pivan-harness task-source-setup; not a public command):
  rh-task-worktree.sh --repo <name> --task T0228-some-task [options]
  rh-task-worktree.sh --repo-path /path/to/repo --branch feature/name [options]
  rh-task-worktree.sh --repo <name> --list-leftovers [options]

Creates or verifies a canonical Pivan feature worktree:
  <root>/<normalized-repo>/<normalized-task-or-branch>

The macOS default root is:
  ~/Library/Application Support/com.pivan.app/worktrees

PIVAN_WORKTREE_ROOT and --root are global-root overrides.

Options:
  --repo <name>                Workspace-catalog repository name
  --repo-path <path>           Explicit canonical source clone (strongest override)
  --repositories-root <path>   Canonical primary-clone root override
  --task <task-path-or-id>     Canonical task path (preferred), or unambiguous selector
  --branch <branch>            Explicit Git branch; path segment is normalized collision-safely
  --branch-prefix <prefix>     Explicit prefix; otherwise new canonical defaults include epic ID
  --base <ref>                 Base ref for a new branch (default: origin/main)
  --primary-branch <branch>    Required primary checkout branch (default: branch from origin/<branch>)
  --harness-root <path>        Harness/control workspace root
  --root <path>                Canonical global worktree-root override
  --check                      Verify only; do not fetch or create
  --list-leftovers             List direct-child no-.git leftovers (read-only; disposal is scheduler-owned)
  --dry-run                    Print resolved paths/actions without mutation
  --no-fetch                   Skip Git fetch before creation
  --allow-dirty-primary        Explicitly accept classified unrelated tracked dirt (not conflicts/unsafe paths)
  -h, --help

Primary clones default to PIVAN_REPOSITORIES_ROOT/<normalized-repo>, or
~/Library/Application Support/com.pivan.app/repositories/<normalized-repo>.
Unrelated untracked files, exact existing task-state paths and generated-only summary
changes are automatically preserved; arbitrary tracked edits require explicit resolution.
The feature checkout uses the committed --base, never primary dirt. Conflicts, ongoing
Git operations, branch/target/ownership and write-root safety remain independent gates.
Absolute paths are always passed to git worktree. Cleanup never removes a registered
worktree, symlink, non-directory, or child containing a local .git marker.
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
    if [ -d "$current/epics" ] && [ -f "$current/README.md" ] && [ -f "$current/AGENTS.md" ]; then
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

normalize_path_segment() {
  [ -f "$PATH_RESOLVER" ] || fail "canonical path resolver is unavailable: $PATH_RESOLVER"
  python3 "$PATH_RESOLVER" segment "$1"
}

resolve_existing_dir() {
  (cd "$1" && pwd -P)
}

app_worktrees_root() {
  [ -f "$PATH_RESOLVER" ] || fail "canonical path resolver is unavailable: $PATH_RESOLVER"
  python3 "$PATH_RESOLVER" root
}

app_repositories_root() {
  [ -f "$REPOSITORY_PATH_RESOLVER" ] || fail "canonical repository path resolver is unavailable: $REPOSITORY_PATH_RESOLVER"
  if [ -n "$REPOSITORIES_ROOT" ]; then
    python3 "$REPOSITORY_PATH_RESOLVER" root --root "$REPOSITORIES_ROOT"
  else
    python3 "$REPOSITORY_PATH_RESOLVER" root
  fi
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
  registered_file=$(mktemp "${TMPDIR:-/tmp}/pivan-registered-worktrees.XXXXXX")
  eligible_file=$(mktemp "${TMPDIR:-/tmp}/pivan-leftover-worktrees.XXXXXX")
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
      BRANCH="$2"
      shift
      ;;
    --branch-prefix)
      [ $# -ge 2 ] || fail "--branch-prefix requires a value"
      BRANCH_PREFIX="$2"
      BRANCH_PREFIX_EXPLICIT=1
      shift
      ;;
    --base)
      [ $# -ge 2 ] || fail "--base requires a value"
      BASE_REF="$2"
      shift
      ;;
    --primary-branch)
      [ $# -ge 2 ] || fail "--primary-branch requires a value"
      EXPECTED_PRIMARY_BRANCH="$2"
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
    --repositories-root)
      [ $# -ge 2 ] || fail "--repositories-root requires a value"
      REPOSITORIES_ROOT=$(abspath "$2")
      shift
      ;;
    --root)
      [ $# -ge 2 ] || fail "--root requires a value"
      APP_WORKTREES_ROOT=$(abspath "$2")
      APP_ROOT_EXPLICIT=1
      shift
      ;;
    --check)
      CHECK_ONLY=1
      ;;
    --list-leftovers)
      LEFTOVER_MODE="list"
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    --no-fetch)
      NO_FETCH=1
      ;;
    --pinned-base)
      [ $# -ge 3 ] || fail "--pinned-base requires an exact commit and verified origin"
      PINNED_BASE="$2"
      EXPECTED_ORIGIN="$3"
      NO_FETCH=1
      shift 2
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
      if [ -n "$TASK_INPUT" ]; then
        fail "unexpected extra argument: $1"
      fi
      TASK_INPUT="$1"
      ;;
  esac
  shift
done

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd -P)
if [ -z "$HARNESS_ROOT" ] && [ -n "${PIVAN_WORKSPACE_ROOT:-}" ]; then
  HARNESS_ROOT=$(abspath "$PIVAN_WORKSPACE_ROOT")
fi
if [ -z "$HARNESS_ROOT" ]; then
  if HARNESS_ROOT=$(find_harness_root "$(pwd -P)"); then
    :
  elif HARNESS_ROOT=$(find_harness_root "$SCRIPT_DIR"); then
    :
  else
    fail "harness root could not be inferred; pass --harness-root /path/to/workspace or set PIVAN_WORKSPACE_ROOT"
  fi
fi
if [ "$DRY_RUN" -eq 0 ] && [ "$CHECK_ONLY" -eq 0 ]; then
  if ! python3 "$SCRIPT_DIR/task_resource_fence.py" check "$HARNESS_ROOT"; then
    exec python3 "$SCRIPT_DIR/task_resource_fence.py" run "$HARNESS_ROOT" /bin/bash "$0" "${original_args[@]}"
  fi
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
if [ -z "$APP_WORKTREES_ROOT" ]; then
  APP_WORKTREES_ROOT=$(app_worktrees_root)
fi
WORKTREE_ROOT="$APP_WORKTREES_ROOT/$REPO_SEGMENT"
PRIMARY_REPO=$(abspath "$PRIMARY_REPO")
WORKTREE_ROOT=$(abspath "$WORKTREE_ROOT")
APP_WORKTREES_ROOT=$(abspath "$APP_WORKTREES_ROOT")

if [ -n "$LEFTOVER_MODE" ]; then
  run_leftover_cleanup "$LEFTOVER_MODE"
  exit 0
fi

if [ -z "$BRANCH" ]; then
  [ -n "$TASK_INPUT" ] || fail "provide --task or --branch"
  case "${TASK_INPUT##*/}" in
    T0000|T0000-*) fail "task ID migration required: use T0001-T9999" ;;
    T[0-9][0-9][0-9][0-9]|T[0-9][0-9][0-9][0-9]-*) ;;
    T*|t[0-9]*) fail "task ID migration required: use T0001-T9999; preserved branch names belong in --branch" ;;
  esac
fi
identity_args=(--workspace "$HARNESS_ROOT" --selector "$TASK_INPUT" --context "${PIVAN_TASK_PATH:-}"
  --repo "$REPO_NAME" --primary "$PRIMARY_REPO" --explicit "$BRANCH")
if [ "$BRANCH_PREFIX_EXPLICIT" -eq 1 ]; then
  identity_args+=(--prefix "$BRANCH_PREFIX")
fi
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
if [ -n "$PINNED_BASE" ]; then
  [ "$REPO_NAME" = pivan-workspace ] && [ "$PRIMARY_REPO" = "$HARNESS_ROOT" ] &&
    [ -n "$FETCH_BRANCH" ] && [ -n "$owner_task" ] && [ "$ALLOW_DIRTY_PRIMARY" -eq 0 ] &&
    [ "$CHECK_ONLY" -eq 0 ] && [ "$DRY_RUN" -eq 0 ] || fail "invalid pinned workspace allocation request"
  EXPECTED_PRIMARY_BRANCH=main
elif [ -z "$EXPECTED_PRIMARY_BRANCH" ]; then
  EXPECTED_PRIMARY_BRANCH=${FETCH_BRANCH:-main}
fi

if [ "$DRY_RUN" -eq 1 ]; then
  info "Dry run only; identity probes are read-only; no mutating git commands will be executed."
  if [ "$NO_FETCH" -eq 0 ] && [ "$CHECK_ONLY" -eq 0 ]; then
    if [ -n "$FETCH_BRANCH" ]; then
      printf 'Would run: git -C %s fetch origin %s --prune\n' "$PRIMARY_REPO" "$FETCH_BRANCH"
    else
      printf 'Would run: git -C %s fetch origin --prune\n' "$PRIMARY_REPO"
    fi
  fi
  if [ "$CHECK_ONLY" -eq 1 ]; then
    printf 'Would verify existing worktree: %s\n' "$WORKTREE_PATH"
  else
    printf 'Would run: mkdir -p %s\n' "$WORKTREE_ROOT"
    printf 'Would run: git -C %s worktree add -b %s %s %s\n' "$PRIMARY_REPO" "$BRANCH" "$WORKTREE_PATH" "$BASE_REF"
  fi
  printf '\nNext steps after create/reuse:\n'
  printf '  cd %s\n' "$WORKTREE_PATH"
  printf '  Review repository-local development/setup instructions before validation.\n'
  printf '  Record branch=%s, base=%s, worktree=%s in the task trace/checklist.\n' "$BRANCH" "$BASE_REF" "$WORKTREE_PATH"
  printf '  Keep the primary checkout on main; commit only reviewed source deliverables on the feature branch.\n'
  exit 0
fi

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

if [ "$CHECK_ONLY" -eq 0 ] && [ "$NO_FETCH" -eq 0 ]; then
  if [ -n "$FETCH_BRANCH" ]; then
    info "Fetching origin $FETCH_BRANCH"
    git -C "$PRIMARY_REPO" fetch origin "$FETCH_BRANCH" --prune
  else
    info "Fetching origin"
    git -C "$PRIMARY_REPO" fetch origin --prune
  fi
fi

if [ -n "$PINNED_BASE" ]; then
  base_sha=$(python3 "$SCRIPT_DIR/task_source_restore.py" --fresh "$PRIMARY_REPO" "$BRANCH" "refs/remotes/$BASE_REF" "$PINNED_BASE" "$EXPECTED_ORIGIN") || exit 1
else
  if ! git -C "$PRIMARY_REPO" rev-parse --verify "$BASE_REF^{commit}" >/dev/null 2>&1; then
    fail "base ref is missing or not a commit: $BASE_REF"
  fi
  base_sha=$(git -C "$PRIMARY_REPO" rev-parse --short "$BASE_REF^{commit}")
fi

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
if [ -n "$PINNED_BASE" ]; then
  [ -z "$existing_branch_path" ] && [ ! -e "$WORKTREE_PATH" ] && [ ! -L "$WORKTREE_PATH" ] ||
    fail "pinned recovery requires a fresh worktree and branch registration"
  mkdir -p "$WORKTREE_ROOT"
  git -C "$PRIMARY_REPO" worktree add -b "$BRANCH" "$WORKTREE_PATH" "$base_sha"
  worktree_created=yes
elif [ -e "$WORKTREE_PATH" ]; then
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
  start_point=$(python3 "$SCRIPT_DIR/task_source_restore.py" "$PRIMARY_REPO" "$HARNESS_ROOT" "$owner_task" "$REPO_NAME" "$BRANCH" "$BASE_REF" "$NO_FETCH") || exit 1
  if git -C "$PRIMARY_REPO" show-ref --verify --quiet "refs/heads/$BRANCH"; then
    info "Adding existing local branch to canonical worktree path"
    git -C "$PRIMARY_REPO" worktree add "$WORKTREE_PATH" "$BRANCH"
  else
    info "Creating task worktree from verified start point $start_point (base: $BASE_REF)"
    git -C "$PRIMARY_REPO" worktree add -b "$BRANCH" "$WORKTREE_PATH" "$start_point"
  fi
  worktree_created=yes
fi

if [ "$CHECK_ONLY" -eq 0 ]; then
  python3 "$SCRIPT_DIR/task_worktree_owner.py" "$WORKTREE_PATH" "$HARNESS_ROOT" "$owner_task" "$worktree_created"
fi

if [ -n "$PINNED_BASE" ]; then
  head_sha=$(git -C "$WORKTREE_PATH" rev-parse --verify HEAD)
else
  head_sha=$(git -C "$WORKTREE_PATH" rev-parse --short HEAD)
fi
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
