#!/usr/bin/env bash
# Open or inspect a Pivan task PR for an explicitly selected source worktree.
set -eu

REPO=""
BASE="main"
HEAD=""
TITLE=""
BODY=""
BODY_FILE=""
TASK_PATH=""
DRAFT=0
DRY_RUN=0
VIEW_ONLY=0

usage() {
  cat <<'USAGE'
Usage:
  pivan-harness task-pr --repo <source-worktree> --title "T150 — Summary" --body-file <path> [options]
  pivan-harness task-pr --repo <source-worktree> --view-only [--head <branch>]

Creates a PR in the explicitly selected repository with the gh-compatible sequence:
  1. gh pr create --base <base> --head <head> --title ... --body-file ...
  2. gh pr view <head> --json number,url,state,mergeStateStatus,headRefName,baseRefName,isDraft

Options:
  --repo <path>         Source repository/worktree (required)
  --base <branch>       PR base branch (default: main)
  --head <branch>       PR head branch (default: selected worktree branch)
  --title <title>       PR title for a new PR
  --body <text>         Inline PR body for a new PR
  --body-file <path>    PR body file; relative paths use the caller directory
  --task <path>         Existing Pivan task folder/kanban.json for automatic feature remote-CI registration.
                        If omitted, a canonical PR body backlink `- Task folder: <path>` is used when present.
  --draft               Create a draft PR
  --view-only           Only query existing PR metadata
  --dry-run             Print the commands without executing GitHub mutations
  -h, --help

The helper never passes --json to gh pr create. It detects an existing PR before
creation and always uses a separate gh pr view metadata query. Update an existing
PR with gh pr edit when its title or body must change.
USAGE
}

info() { printf '==> %s\n' "$1"; }
fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

quote_for_display() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\''/g")"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --repo)
      [ $# -ge 2 ] || fail "--repo requires a value"
      REPO="$2"
      shift
      ;;
    --base)
      [ $# -ge 2 ] || fail "--base requires a value"
      BASE="$2"
      shift
      ;;
    --head)
      [ $# -ge 2 ] || fail "--head requires a value"
      HEAD="$2"
      shift
      ;;
    --title)
      [ $# -ge 2 ] || fail "--title requires a value"
      TITLE="$2"
      shift
      ;;
    --body)
      [ $# -ge 2 ] || fail "--body requires a value"
      BODY="$2"
      shift
      ;;
    --body-file)
      [ $# -ge 2 ] || fail "--body-file requires a value"
      BODY_FILE="$2"
      shift
      ;;
    --task)
      [ $# -ge 2 ] || fail "--task requires a value"
      TASK_PATH="$2"
      shift
      ;;
    --draft) DRAFT=1 ;;
    --view-only) VIEW_ONLY=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      usage >&2
      exit 2
      ;;
  esac
  shift
done

command -v git >/dev/null 2>&1 || fail "git is required but was not found in PATH"
if ! CALLER_DIR=$(pwd -P 2>/dev/null); then
  fail "could not resolve caller directory"
fi
[ -n "$REPO" ] || fail "--repo is required"
[ -d "$REPO" ] || fail "repository path is not a directory: $REPO"
if ! REPO=$(cd "$REPO" 2>/dev/null && pwd -P); then
  fail "could not resolve repository path: $REPO"
fi
if ! git -C "$REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "not a git repository/worktree: $REPO"
fi

if [ -z "$HEAD" ]; then
  HEAD=$(git -C "$REPO" branch --show-current 2>/dev/null || true)
fi
[ -n "$HEAD" ] || fail "could not determine head branch; pass --head"
git check-ref-format --branch "$BASE" >/dev/null 2>&1 || fail "invalid base branch name: $BASE"
git check-ref-format --branch "$HEAD" >/dev/null 2>&1 || fail "invalid head branch name: $HEAD"
[ "$HEAD" != "$BASE" ] || fail "head branch and base branch are both $BASE; create a task feature branch first"
if ! git -C "$REPO" rev-parse --verify "$BASE^{commit}" >/dev/null 2>&1 && \
   ! git -C "$REPO" rev-parse --verify "origin/$BASE^{commit}" >/dev/null 2>&1; then
  fail "base branch was not found in the selected repository: $BASE"
fi
if ! git -C "$REPO" rev-parse --verify "$HEAD^{commit}" >/dev/null 2>&1 && \
   ! git -C "$REPO" rev-parse --verify "origin/$HEAD^{commit}" >/dev/null 2>&1; then
  fail "head branch was not found in the selected repository: $HEAD"
fi
if [ -n "$BODY_FILE" ]; then
  [ -f "$BODY_FILE" ] || fail "body file not found: $BODY_FILE"
  case "$BODY_FILE" in
    /*) ;;
    *)
      BODY_FILE="$CALLER_DIR/$BODY_FILE"
      ;;
  esac
fi

PR_JSON_FIELDS="number,url,state,mergeStateStatus,headRefName,baseRefName,headRefOid,isDraft,statusCheckRollup"

derive_task_path_from_body_file() {
  [ -n "$BODY_FILE" ] || return 0
  [ -f "$BODY_FILE" ] || return 0
  awk '
    BEGIN { found = 0 }
    /^- Task folder:[[:space:]]*/ {
      sub(/^- Task folder:[[:space:]]*/, "")
      print
      found = 1
      exit
    }
    END { exit found ? 0 : 1 }
  ' "$BODY_FILE" 2>/dev/null || true
}

if [ -z "$TASK_PATH" ]; then
  DERIVED_TASK_PATH=$(derive_task_path_from_body_file)
  if [ -n "$DERIVED_TASK_PATH" ]; then
    TASK_PATH="$DERIVED_TASK_PATH"
  fi
fi

canonicalize_task_path() {
  input_path="$1"
  case "$input_path" in
    /*) candidate_path="$input_path" ;;
    *) candidate_path="$CALLER_DIR/$input_path" ;;
  esac
  if [ -d "$candidate_path" ]; then
    if ! resolved_task_path=$(cd "$candidate_path" 2>/dev/null && pwd -P); then
      fail "could not resolve task directory: $input_path"
    fi
    printf '%s\n' "$resolved_task_path"
    return 0
  fi
  if [ -f "$candidate_path" ]; then
    task_file_name=$(basename "$candidate_path")
    [ "$task_file_name" = "kanban.json" ] || fail "task path must be a directory or kanban.json: $input_path"
    task_file_dir=$(dirname "$candidate_path")
    if ! resolved_task_dir=$(cd "$task_file_dir" 2>/dev/null && pwd -P); then
      fail "could not resolve task file directory: $input_path"
    fi
    printf '%s/%s\n' "$resolved_task_dir" "$task_file_name"
    return 0
  fi
  fail "task path does not exist: $input_path"
}

if [ -n "$TASK_PATH" ]; then
  TASK_PATH=$(canonicalize_task_path "$TASK_PATH")
fi

if [ "$DRY_RUN" -eq 1 ]; then
  info "Selected repository: $REPO"
  info "Dry run only; no GitHub commands will be executed."
  printf 'Would run from %s: gh pr view %s --json %s\n' \
    "$(quote_for_display "$REPO")" "$(quote_for_display "$HEAD")" "$PR_JSON_FIELDS"
  if [ "$VIEW_ONLY" -eq 0 ]; then
    [ -n "$TITLE" ] || fail "--title is required to create a new PR"
    printf 'Would run from %s: gh pr create --base %s --head %s --title %s' \
      "$(quote_for_display "$REPO")" "$(quote_for_display "$BASE")" \
      "$(quote_for_display "$HEAD")" "$(quote_for_display "$TITLE")"
    if [ "$DRAFT" -eq 1 ]; then printf ' --draft'; fi
    if [ -n "$BODY_FILE" ]; then
      printf ' --body-file %s' "$(quote_for_display "$BODY_FILE")"
    elif [ -n "$BODY" ]; then
      printf ' --body %s' "$(quote_for_display "$BODY")"
    else
      printf ' --body %s' "$(quote_for_display "Pivan task PR")"
    fi
    printf '\n'
    printf 'Would run from %s: gh pr view %s --json %s\n' \
      "$(quote_for_display "$REPO")" "$(quote_for_display "$HEAD")" "$PR_JSON_FIELDS"
  fi
  exit 0
fi

command -v gh >/dev/null 2>&1 || fail "gh is required but was not found in PATH"
info "Selected repository: $REPO"
info "Current git status (manual commit boundary check):"
git -C "$REPO" status --short --branch

register_feature_remote_ci() {
  [ -n "$TASK_PATH" ] || return 0
  json_payload="$1"
  [ -n "$json_payload" ] || return 0
  if [ ! -f "$TASK_PATH/kanban.json" ]; then
    printf 'WARNING: task path %s is not eligible for feature remote CI registration: remote CI enrollment is Kanban-only; PR metadata above remains authoritative.\n' "$TASK_PATH" >&2
    return 0
  fi
  task_scratch=$(python3 "$(dirname "$0")/rh-task-scratch.py" path "$TASK_PATH" --create) || fail "could not resolve root task scratch"
  tmp_json=$(mktemp "$task_scratch/pivan-task-pr.XXXXXX") || fail "could not create temporary PR metadata file"
  printf '%s\n' "$json_payload" >"$tmp_json"
  info "Registering feature remote CI request for task metadata"
  if registration_output=$(python3 "$(dirname "$0")/rh-kanban-remote-ci.py" register-pr-json \
    --task "$TASK_PATH" \
    --pr-json "$tmp_json" \
    --kind feature \
    --repo-label "$(basename "$REPO")" \
    --repo-path "$REPO" 2>&1); then
    rm -f "$tmp_json"
  else
    registration_status=$?
    rm -f "$tmp_json"
    if printf '%s\n' "$registration_output" | grep -q 'missing existing kanban.json under .*remote CI enrollment is Kanban-only'; then
      printf 'WARNING: task path %s is not eligible for feature remote CI registration: remote CI enrollment is Kanban-only; PR metadata above remains authoritative.\n' "$TASK_PATH" >&2
      printf '%s\n' "$registration_output" >&2
      return 0
    fi
    printf '%s\n' "$registration_output" >&2
    fail "feature remote-CI registration failed with exit $registration_status"
  fi
  printf '%s\n' "$registration_output"
  if printf '%s\n' "$registration_output" | grep -q '"skipped": true'; then
    fail "feature remote-CI registration was skipped; ensure task context and workflow identity are available"
  fi
}

cd "$REPO"
existing_json=$(gh pr view "$HEAD" --json "$PR_JSON_FIELDS" 2>/dev/null || true)
if [ -n "$existing_json" ]; then
  info "Existing PR found for $HEAD"
  printf '%s\n' "$existing_json"
  register_feature_remote_ci "$existing_json"
  if [ "$VIEW_ONLY" -eq 0 ]; then
    info "Update the existing PR body/title with gh pr edit if needed; not creating another PR."
  fi
  exit 0
fi

[ "$VIEW_ONLY" -eq 0 ] || fail "no existing PR found for $HEAD"
[ -n "$TITLE" ] || fail "--title is required to create a new PR"

create_args=(pr create --base "$BASE" --head "$HEAD" --title "$TITLE")
if [ "$DRAFT" -eq 1 ]; then create_args=("${create_args[@]}" --draft); fi
if [ -n "$BODY_FILE" ]; then
  create_args=("${create_args[@]}" --body-file "$BODY_FILE")
elif [ -n "$BODY" ]; then
  create_args=("${create_args[@]}" --body "$BODY")
else
  create_args=("${create_args[@]}" --body "Pivan task PR")
fi

info "Creating PR without gh pr create --json"
gh "${create_args[@]}"
info "Querying PR metadata"
created_json=$(gh pr view "$HEAD" --json "$PR_JSON_FIELDS")
printf '%s\n' "$created_json"
register_feature_remote_ci "$created_json"
