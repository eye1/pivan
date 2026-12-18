#!/usr/bin/env bash
set -eu

REPO=""
BASE="main"
BASE_OVERRIDE=0
HEAD=""
TITLE=""
BODY=""
BODY_FILE=""
TASK_PATH=""
EXPLICIT_TASK=0
DRAFT=0
DRY_RUN=0
VIEW_ONLY=0
PR_NUMBER=""
SAVE=0

usage() {
  cat <<'USAGE'
Usage:
  pivan-harness task-pr --repo <source-worktree> --title "T150 — Summary" --body-file <path> [options]
  pivan-harness task-pr --repo <source-worktree> --view-only [--head <branch> [--base <branch>] | --pr <n>] [--save --task <path>]

Creates a PR in the explicitly selected repository with the gh-compatible sequence:
  1. Query matching repository/head/base history; reuse a current OPEN PR.
  2. gh pr create --base <base> --head <head> --title ... --body-file ...
  3. gh pr view <created-url> --json number,url,state,mergeStateStatus,headRefName,baseRefName,isDraft

Options:
  --repo <path>         Source repository/worktree (required)
  --base <branch>       PR base for branch selection/creation (default: main)
  --head <branch>       PR head branch (default: selected worktree branch)
  --pr <n>              View a PR by number instead of head/base
  --title <title>       PR title for a new PR
  --body <text>         Inline PR body for a new PR
  --body-file <path>    PR body file; relative paths use the caller directory
  --task <path>         Task folder or kanban.json. Required explicitly with --save.
                        New PRs with a canonical explicit task get a `Task: TNNNN — <slug>` line.
                        Dry-run previews it; conflicting authored references are kept with a warning.
                        For recording and CI, omission still permits a `- Task folder: <path>` backlink.
  --draft               Create a draft PR
  --view-only           Print existing PR JSON and a compact fact line, including merge facts when merged
  --save                With --view-only, also save PR JSON to task evidence scratch and print its path
  --dry-run             Print the commands without GitHub calls or evidence/PR writes
  -h, --help

The helper never passes --json to gh pr create. MERGED history permits a follow-up;
CLOSED-unmerged, ambiguous metadata and query errors stop before creation.
View-only can report historical PRs but never records PRs in Kanban or enrolls CI.
Evidence snapshots never overwrite existing files.
For a created or reused PR, exit 3 means Kanban recording did not complete successfully;
this invocation did not reach registration. Inspect the saved effects. The printed
kanban-pr-record command corrects metadata only. For a verified, unique open match,
omit --title to reuse without creating; selection is by repository/head/base, not PR number.
Recognized non-enrolled CI skips warn successfully unless an enrollment/hosted-CI
contract requires registration. Other registration failures preserve the PR identity
and fail; verify any saved monitoring association and applicable hosted-CI request.
Before creating or reusing a PR, the local head branch must equal the branch on origin
(push first); otherwise it stops with no PR mutation.
Update an existing PR with gh pr edit when its title or body must change.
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
      BASE_OVERRIDE=1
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
      EXPLICIT_TASK=1
      shift
      ;;
    --pr)
      [ $# -ge 2 ] || fail "--pr requires a value"
      [[ "$2" =~ ^[1-9][0-9]*$ ]] || fail "--pr requires a positive PR number"
      PR_NUMBER="$2"
      shift
      ;;
    --draft) DRAFT=1 ;;
    --view-only) VIEW_ONLY=1 ;;
    --save) SAVE=1 ;;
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

if [ -n "$PR_NUMBER" ]; then
  [ "$VIEW_ONLY" -eq 1 ] || fail "--pr requires --view-only"
  [ -z "$HEAD" ] && [ "$BASE_OVERRIDE" -eq 0 ] || fail "--pr cannot be combined with --head or --base"
fi
if [ "$SAVE" -eq 1 ]; then
  [ "$VIEW_ONLY" -eq 1 ] || fail "--save requires --view-only"
  [ -n "$TASK_PATH" ] || fail "--save requires an explicit --task"
fi

command -v git >/dev/null 2>&1 || fail "git is required but was not found in PATH"
if [ -n "${PIVAN_INVOKER_CWD:-}" ]; then
  CALLER_DIR="$PIVAN_INVOKER_CWD"
elif ! CALLER_DIR=$(pwd -P 2>/dev/null); then
  fail "could not resolve caller directory"
fi

absolute_from_caller() {
  case "$1" in
    /*) printf '%s\n' "$1" ;;
    *) printf '%s/%s\n' "$CALLER_DIR" "$1" ;;
  esac
}

[ -n "$REPO" ] || fail "--repo is required"
REPO=$(absolute_from_caller "$REPO")
[ -d "$REPO" ] || fail "repository path is not a directory: $REPO"
if ! REPO=$(cd "$REPO" 2>/dev/null && pwd -P); then
  fail "could not resolve repository path: $REPO"
fi
if ! git -C "$REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  fail "not a git repository/worktree: $REPO"
fi

if [ -z "$PR_NUMBER" ]; then
  if [ -z "$HEAD" ]; then
    HEAD=$(git -C "$REPO" branch --show-current 2>/dev/null || true)
  fi
  [ -n "$HEAD" ] || fail "could not determine head branch in repository $REPO; pass --head"
  git check-ref-format --branch "$BASE" >/dev/null 2>&1 || fail "invalid base branch name: $BASE"
  git check-ref-format --branch "$HEAD" >/dev/null 2>&1 || fail "invalid head branch name: $HEAD"
  [ "$HEAD" != "$BASE" ] || fail "head branch and base branch are both $BASE (repository: $REPO, branch: $HEAD); create a task feature branch first"
  if ! git -C "$REPO" rev-parse --verify "$BASE^{commit}" >/dev/null 2>&1 && \
     ! git -C "$REPO" rev-parse --verify "origin/$BASE^{commit}" >/dev/null 2>&1; then
    fail "base branch was not found in the selected repository: $BASE (repository: $REPO)"
  fi
  if ! git -C "$REPO" rev-parse --verify "$HEAD^{commit}" >/dev/null 2>&1 && \
     ! git -C "$REPO" rev-parse --verify "origin/$HEAD^{commit}" >/dev/null 2>&1; then
    fail "head branch was not found in the selected repository: $HEAD (repository: $REPO)"
  fi
fi
if [ -n "$BODY_FILE" ]; then
  BODY_FILE=$(absolute_from_caller "$BODY_FILE")
  [ -f "$BODY_FILE" ] || fail "body file not found: $BODY_FILE"
fi

PR_JSON_FIELDS="number,url,state,mergeStateStatus,headRefName,baseRefName,headRefOid,isDraft,statusCheckRollup"
VIEW_FIELDS="$PR_JSON_FIELDS,mergeCommit,mergedAt"
SELECTOR="${PR_NUMBER:-$HEAD}"
SAVE_TASK=""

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
    printf '%s\n' "$resolved_task_dir"
    return 0
  fi
  fail "task path does not exist: $input_path"
}

if [ "$SAVE" -eq 1 ]; then
  SAVE_TASK=$(absolute_from_caller "$TASK_PATH")
  TASK_PATH="$SAVE_TASK"
  if [ "${TASK_PATH##*/}" = kanban.json ]; then TASK_PATH="${TASK_PATH%/*}"; fi
elif [ -n "$TASK_PATH" ]; then
  TASK_PATH=$(canonicalize_task_path "$TASK_PATH")
fi

RUNTIME_DIR="$(cd "$(dirname "$0")" && pwd -P)"
BRIEF_HELPER="$RUNTIME_DIR/rh-task-pr-brief.py"
REFERENCE_TASK=""
if [ "$EXPLICIT_TASK" -eq 1 ]; then REFERENCE_TASK="$TASK_PATH"; fi
BRIEF=""
if [ -n "$TASK_PATH" ] && [ "$VIEW_ONLY" -eq 0 ]; then
  BRIEF=$(python3 "$BRIEF_HELPER" brief "$TASK_PATH") || fail "could not read the task brief from the checklist Goal"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  info "Selected repository: $REPO"
  info "Dry run only; no GitHub commands will be executed."
  if [ "$VIEW_ONLY" -eq 1 ]; then
    printf 'Would run from %s: gh pr view %s --json %s\n' \
      "$(quote_for_display "$REPO")" "$(quote_for_display "$SELECTOR")" "$VIEW_FIELDS"
    if [ "$SAVE" -eq 1 ]; then info "Would save PR JSON in evidence scratch for $SAVE_TASK"; fi
  else
    [ -n "$TITLE" ] || fail "--title is required to create a new PR"
    printf 'Would query matching OPEN/history via gh pr list --state all --head %s --base %s; create only if absent or MERGED.\n' \
      "$(quote_for_display "$HEAD")" "$(quote_for_display "$BASE")"
    if [ -n "$BRIEF" ]; then
      printf 'Would prepend the task brief to the PR body: %s\n' "$BRIEF"
    fi
    if [ -n "$REFERENCE_TASK" ]; then
      python3 "$BRIEF_HELPER" compose "$BRIEF" "$REFERENCE_TASK" "${BODY:-Pivan task PR}" "$BODY_FILE" || fail "could not preview the PR body"
    fi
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
      "$(quote_for_display "$REPO")" "'<created-url>'" "$PR_JSON_FIELDS"
  fi
  exit 0
fi

command -v gh >/dev/null 2>&1 || fail "gh is required but was not found in PATH"
command -v python3 >/dev/null 2>&1 || fail "python3 is required but was not found in PATH"
OUTCOMES="$RUNTIME_DIR/rh-task-pr-outcomes.py"
info "Selected repository: $REPO"
info "Current git status (manual commit boundary check):"
git --no-optional-locks -C "$REPO" status --short --branch

record_task_pr_and_register_ci() {
  [ -n "$TASK_PATH" ] || return 0
  json_payload="$1"
  [ -n "$json_payload" ] || return 0
  printf '%s\n' "$json_payload" | python3 "$OUTCOMES" record "$TASK_PATH" || {
    record_status=$?
    printf '%s\n' 'PR metadata is printed above. Kanban recording was not confirmed; inspect the saved row. This invocation did not reach monitoring registration. kanban-pr-record corrects metadata only.' >&2
    return "$record_status"
  }
  [ -f "$TASK_PATH/kanban.json" ] || return 0
  task_scratch=$(python3 "$RUNTIME_DIR/rh-task-scratch.py" path "$TASK_PATH" --create) || fail "PR exists and Kanban recording succeeded; monitoring registration not reached: could not resolve root task scratch."
  tmp_json=$(mktemp "$task_scratch/pivan-task-pr.XXXXXX") || fail "PR exists and Kanban recording succeeded; monitoring registration not reached: could not create temporary PR metadata file."
  printf '%s\n' "$json_payload" >"$tmp_json"
  info "Registering feature remote CI request for task metadata"
  if registration_output=$(python3 "$RUNTIME_DIR/rh-kanban-remote-ci.py" register-pr-json \
    --task "$TASK_PATH" \
    --pr-json "$tmp_json" \
    --kind feature \
    --repo-label "$(basename "$REPO")" \
    --repo-path "$REPO" 2>&1); then
    rm -f "$tmp_json"
  else
    registration_status=$?
    rm -f "$tmp_json"
    printf '%s\n' "$registration_output" >&2
    fail "PR exists and Kanban recording succeeded; feature remote-CI registration failed with exit $registration_status. Verify the saved monitoring association and any required hosted-CI request for this task and PR before retrying."
  fi
  printf '%s\n' "$registration_output"
  if ! printf '%s\n' "$registration_output" | python3 "$OUTCOMES" registration "$json_payload" "$TASK_PATH" "$REPO"; then
    fail "PR exists and Kanban recording succeeded; could not verify the feature remote-CI registration receipt. Verify the saved monitoring association and any required hosted-CI request for this task and PR before retrying."
  fi
}

checklist_reminder() {
  [ -n "$TASK_PATH" ] || return 0
  python3 "$RUNTIME_DIR/checklist_reminder.py" "$TASK_PATH" --event delivery || true
}

cd "$REPO"
unset GH_REPO
repo_url=$(gh repo view --json url --jq .url) || fail "repository query failed; no PR mutation attempted"
REPOSITORY_URL=$(printf '%s\n' "$repo_url" | python3 "$OUTCOMES" repository) || fail "invalid repository identity"

if [ "$VIEW_ONLY" -eq 1 ]; then
  viewed_json=$(gh pr view "$SELECTOR" --repo "$REPOSITORY_URL" --json "$VIEW_FIELDS") || fail "no existing PR found or query failed for $SELECTOR"
  printf '%s\n' "$viewed_json" | python3 "$OUTCOMES" view "$REPOSITORY_URL" "$HEAD" "$BASE" "$PR_NUMBER" "$SAVE_TASK"
  checklist_reminder
  exit 0
fi

if git -C "$REPO" rev-parse --verify "refs/heads/$HEAD^{commit}" >/dev/null 2>&1; then
  local_head=$(git -C "$REPO" rev-parse "refs/heads/$HEAD^{commit}")
  remote_head=$(git -C "$REPO" ls-remote --heads origin "refs/heads/$HEAD" | awk 'NR==1 {print $1}') || \
    fail "could not read origin/$HEAD; no PR mutation attempted"
  [ -n "$remote_head" ] || fail "branch $HEAD is not on origin; push it first (no PR mutation attempted)"
  [ "$local_head" = "$remote_head" ] || \
    fail "local $HEAD ($local_head) differs from origin ($remote_head); push your branch first (no PR mutation attempted)"
fi

history_json=$(gh pr list --repo "$REPOSITORY_URL" --state all --head "$HEAD" --base "$BASE" --limit 100 --json "$PR_JSON_FIELDS") || fail "PR query failed; no PR mutation attempted"
existing_json=$(printf '%s\n' "$history_json" | python3 "$OUTCOMES" select "$REPOSITORY_URL" "$HEAD" "$BASE") || fail "unsafe PR selection; no PR mutation attempted"
if [ -n "$existing_json" ]; then
  info "Existing PR found for $HEAD"
  printf '%s\n' "$existing_json"
  record_task_pr_and_register_ci "$existing_json"
  info "Update the existing PR body/title with gh pr edit if needed; not creating another PR."
  checklist_reminder
  exit 0
fi

[ -n "$TITLE" ] || fail "--title is required to create a new PR"

create_args=(pr create --repo "$REPOSITORY_URL" --base "$BASE" --head "$HEAD" --title "$TITLE")
if [ "$DRAFT" -eq 1 ]; then create_args=("${create_args[@]}" --draft); fi
if [ -n "$BRIEF" ] || [ -n "$REFERENCE_TASK" ]; then
  BRIEF_TMP_DIR=$(mktemp -d) || fail "could not create PR body staging directory"
  trap 'rm -rf "$BRIEF_TMP_DIR"' EXIT
  composed_body="$BRIEF_TMP_DIR/pr-body.md"
  python3 "$BRIEF_HELPER" compose "$BRIEF" "$REFERENCE_TASK" "${BODY:-Pivan task PR}" "$BODY_FILE" "$composed_body" || fail "could not compose the PR body"
  create_args=("${create_args[@]}" --body-file "$composed_body")
elif [ -n "$BODY_FILE" ]; then
  create_args=("${create_args[@]}" --body-file "$BODY_FILE")
elif [ -n "$BODY" ]; then
  create_args=("${create_args[@]}" --body "$BODY")
else
  create_args=("${create_args[@]}" --body "Pivan task PR")
fi

info "Creating PR without gh pr create --json"
if create_output=$(gh "${create_args[@]}"); then
  printf '%s\n' "$create_output"
else
  printf '%s\n' "$create_output"
  fail "PR creation outcome is uncertain; inspect matching PRs before any further write. Kanban recording and monitoring registration were not reached."
fi
created_url=$(printf '%s\n' "$create_output" | python3 "$OUTCOMES" created-url "$REPOSITORY_URL") || fail "PR creation returned an uncertain identity; inspect the output above before any further write. Kanban recording and monitoring registration were not reached."
info "Querying PR metadata by created URL: $created_url"
created_payload=$(gh pr view "$created_url" --repo "$REPOSITORY_URL" --json "$PR_JSON_FIELDS") || fail "Creation returned $created_url, but the metadata query failed. Inspect that PR; do not repeat creation. Kanban recording and monitoring registration were not reached."
created_json=$(printf '%s\n' "$created_payload" | python3 "$OUTCOMES" created "$REPOSITORY_URL" "$HEAD" "$BASE" "$created_url") || fail "Creation returned $created_url, but its metadata did not verify. Inspect that PR; do not repeat creation. Kanban recording and monitoring registration were not reached."
printf '%s\n' "$created_json"
record_task_pr_and_register_ci "$created_json"
checklist_reminder
