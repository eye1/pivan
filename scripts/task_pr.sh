#!/usr/bin/env bash
# Open or inspect a RepoHub GUI task PR without using unsupported gh pr create --json.
set -eu

BASE="main"
HEAD=""
TITLE=""
BODY=""
BODY_FILE=""
DRAFT=0
DRY_RUN=0
VIEW_ONLY=0

usage() {
  cat <<'USAGE'
Usage:
  scripts/task_pr.sh --title "T228 — Summary" --body-file /tmp/pr-body.md [options]
  scripts/task_pr.sh --view-only [--head <branch>]

Creates a PR with the local gh-compatible sequence:
  1. gh pr create --base main --head <branch> --title ... --body-file ...
  2. gh pr view <branch> --json number,url,state,mergeStateStatus,headRefName,baseRefName,isDraft

Options:
  --base <branch>       PR base branch (default: main)
  --head <branch>       PR head branch (default: current git branch)
  --title <title>       PR title for a new PR
  --body <text>         Inline PR body for a new PR
  --body-file <path>    PR body file for a new PR
  --draft               Create a draft PR
  --view-only           Only query existing PR metadata
  --dry-run             Print the gh commands without executing them
  -h, --help

Do not pass --json to gh pr create; this installed gh supports JSON on gh pr view.
Before running, commit only reviewed RepoHub GUI source/docs/script deliverables; do not
commit harness task-state files into this source PR.

If automatic visual smoke captured screenshots, promote them before terminalization with:
  scripts/pr_smoke_assets.sh --task <TNNN> --label "<scenario>" --screenshot <path>
Then commit the generated .github/pr-assets/<task-id>/ files and paste the printed durable
GitHub file-link Markdown into the PR body/comment. The primary link contract is an
authenticated github.com/.../blob/main/.github/pr-assets/... page that survives feature
branch cleanup in this private repo; public/raw inline image rendering is not required.
Do not use generic local-only/no-upload-target fallback text. Local-only fallback is allowed
only when this helper cannot run, no screenshot was
captured, the task is non-visual, PR/source-branch context is unavailable, or an explicit
operator-approved/verified technical limitation is recorded with artifact paths and helper
diagnostics.
USAGE
}

info() { printf '==> %s\n' "$1"; }
fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

quote_for_display() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\''/g")"
}

while [ $# -gt 0 ]; do
  case "$1" in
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
    --draft)
      DRAFT=1
      ;;
    --view-only)
      VIEW_ONLY=1
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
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

if [ -z "$HEAD" ]; then
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    HEAD=$(git branch --show-current 2>/dev/null || true)
  fi
fi
[ -n "$HEAD" ] || fail "could not determine head branch; pass --head"
[ "$HEAD" != "$BASE" ] || fail "head branch and base branch are both $BASE; create a task feature branch first"

PR_JSON_FIELDS="number,url,state,mergeStateStatus,headRefName,baseRefName,isDraft"

if [ "$DRY_RUN" -eq 1 ]; then
  info "Dry run only; no GitHub commands will be executed."
  printf 'Would run: gh pr view %s --json %s\n' "$(quote_for_display "$HEAD")" "$PR_JSON_FIELDS"
  if [ "$VIEW_ONLY" -eq 0 ]; then
    [ -n "$TITLE" ] || fail "--title is required to create a new PR"
    printf 'Would run: gh pr create --base %s --head %s --title %s' \
      "$(quote_for_display "$BASE")" "$(quote_for_display "$HEAD")" "$(quote_for_display "$TITLE")"
    if [ "$DRAFT" -eq 1 ]; then printf ' --draft'; fi
    if [ -n "$BODY_FILE" ]; then
      printf ' --body-file %s' "$(quote_for_display "$BODY_FILE")"
    elif [ -n "$BODY" ]; then
      printf ' --body %s' "$(quote_for_display "$BODY")"
    else
      printf ' --body %s' "$(quote_for_display "RepoHub task PR")"
    fi
    printf '\n'
    printf 'Would run: gh pr view %s --json %s\n' "$(quote_for_display "$HEAD")" "$PR_JSON_FIELDS"
  fi
  exit 0
fi

command -v gh >/dev/null 2>&1 || fail "gh is required but was not found in PATH"

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  info "Current git status (manual commit boundary check):"
  git status --short --branch
fi

existing_json=$(gh pr view "$HEAD" --json "$PR_JSON_FIELDS" 2>/dev/null || true)
if [ -n "$existing_json" ]; then
  info "Existing PR found for $HEAD"
  printf '%s\n' "$existing_json"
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
  [ -f "$BODY_FILE" ] || fail "body file not found: $BODY_FILE"
  create_args=("${create_args[@]}" --body-file "$BODY_FILE")
elif [ -n "$BODY" ]; then
  create_args=("${create_args[@]}" --body "$BODY")
else
  create_args=("${create_args[@]}" --body "RepoHub task PR")
fi

info "Creating PR without gh pr create --json"
gh "${create_args[@]}"
info "Querying PR metadata"
gh pr view "$HEAD" --json "$PR_JSON_FIELDS"
