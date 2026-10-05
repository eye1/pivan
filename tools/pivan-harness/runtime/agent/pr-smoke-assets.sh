#!/usr/bin/env bash
# Promote smoke screenshots into committed PR assets and print durable GitHub file links.
set -eu

TASK_ID=""
HEAD_REF=""
DURABLE_REF="main"
REPO_SLUG=""
DRY_RUN=0
NEXT_LABEL=""
SCREENSHOTS=()
LABELS=()

usage() {
  cat <<'USAGE'
Usage:
  pivan-harness pr-smoke-assets --source-worktree /absolute/source-worktree --task T0256 --label "General icon" --screenshot /absolute/icon.png [options]

Copies one or more reviewed smoke screenshots into:
  .github/pr-assets/<task-id>/<NN>-<safe-label>.<ext>

Then prints durable authenticated GitHub file links suitable for a PR body/comment:
  [Smoke screenshot](https://github.com/<owner>/<repo>/blob/main/.github/pr-assets/<task-id>/01-smoke.png)

The durable link targets the post-merge ref (main by default) so authenticated repo
members can still click it after the feature branch is deleted. A source-branch preview
link is printed separately for pre-merge review convenience; raw.githubusercontent.com
links are intentionally not emitted for private-repo evidence.

Options:
  --task <TNNNN>        Pivan task ID used as the asset folder (required)
  --screenshot <path>   Screenshot file to copy; repeat for multiple images
  --label <text>        Label for the next --screenshot (optional; repeat before each image)
  --head <branch-or-sha> Source-branch file-link ref (default: current git branch)
  --durable-ref <ref>   Post-merge durable file-link ref (default: main)
  --repo <owner/repo>   GitHub repo slug (default: parsed from origin remote)
  --dry-run             Print planned copies/Markdown without writing files
  -h, --help

Run this from the Pivan task worktree before opening/updating the PR. Commit the
created .github/pr-assets/<task-id>/ files with reviewed source changes when they are
intended PR evidence. If this helper cannot run, record its exact error and artifact paths
as the screenshot fallback reason; do not use generic "local-only/no upload target" text.
USAGE
}

fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
info() { printf '==> %s\n' "$1"; }

sanitize_label() {
  printf '%s' "$1" |
    tr '[:upper:]' '[:lower:]' |
    sed -E 's/[^a-z0-9]+/-/g; s/^-+//; s/-+$//; s/-+/-/g'
}

file_ext() {
  local path base ext
  path="$1"
  base=${path##*/}
  case "$base" in
    *.*) ext=${base##*.} ;;
    *) ext="" ;;
  esac
  printf '%s' "$(printf '%s' "$ext" | tr '[:upper:]' '[:lower:]')"
}

origin_repo_slug() {
  local remote slug
  remote=$(git config --get remote.origin.url 2>/dev/null || true)
  [ -n "$remote" ] || return 1
  case "$remote" in
    git@github.com:*) slug=${remote#git@github.com:} ;;
    https://github.com/*) slug=${remote#https://github.com/} ;;
    http://github.com/*) slug=${remote#http://github.com/} ;;
    *) return 1 ;;
  esac
  slug=${slug%.git}
  printf '%s' "$slug"
}

current_head_ref() {
  git branch --show-current 2>/dev/null || true
}

add_screenshot() {
  [ -n "$1" ] || fail "--screenshot requires a value"
  SCREENSHOTS+=("$1")
  LABELS+=("$NEXT_LABEL")
  NEXT_LABEL=""
}

while [ $# -gt 0 ]; do
  case "$1" in
    --task)
      [ $# -ge 2 ] || fail "--task requires a value"
      TASK_ID="$2"
      shift
      ;;
    --screenshot)
      [ $# -ge 2 ] || fail "--screenshot requires a value"
      add_screenshot "$2"
      shift
      ;;
    --label)
      [ $# -ge 2 ] || fail "--label requires a value"
      NEXT_LABEL="$2"
      shift
      ;;
    --head)
      [ $# -ge 2 ] || fail "--head requires a value"
      HEAD_REF="$2"
      shift
      ;;
    --durable-ref)
      [ $# -ge 2 ] || fail "--durable-ref requires a value"
      DURABLE_REF="$2"
      shift
      ;;
    --repo)
      [ $# -ge 2 ] || fail "--repo requires a value"
      REPO_SLUG="$2"
      shift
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

[ -n "$TASK_ID" ] || fail "--task is required"
case "$TASK_ID" in
  T0000) fail "--task must be in T0001–T9999" ;;
  T[0-9][0-9][0-9][0-9]) ;;
  *) fail "--task requires a canonical four-digit ID, T0001–T9999" ;;
esac
[ ${#SCREENSHOTS[@]} -gt 0 ] || fail "at least one --screenshot is required"
[ -z "$NEXT_LABEL" ] || fail "--label must be followed by --screenshot"

if [ -z "$HEAD_REF" ]; then
  HEAD_REF=$(current_head_ref)
fi
[ -n "$HEAD_REF" ] || fail "could not determine head ref; pass --head"
[ -n "$DURABLE_REF" ] || fail "--durable-ref requires a non-empty value"

if [ -z "$REPO_SLUG" ]; then
  REPO_SLUG=$(origin_repo_slug || true)
fi
[ -n "$REPO_SLUG" ] || fail "could not determine GitHub repo slug; pass --repo owner/repo"
case "$REPO_SLUG" in
  */*) ;;
  *) fail "--repo must be owner/repo" ;;
esac

ASSET_DIR=".github/pr-assets/$TASK_ID"
# Never follow redirected output directories out of the selected checkout.
for directory in .github .github/pr-assets "$ASSET_DIR"; do
  [ ! -L "$directory" ] || fail "asset output directory must not be a symlink: $directory"
done
if [ "$DRY_RUN" -eq 0 ]; then
  mkdir -p "$ASSET_DIR"
fi

printf '## Smoke screenshot PR assets\n\n'
printf 'Task: `%s`\n\n' "$TASK_ID"

index=1
for screenshot in "${SCREENSHOTS[@]}"; do
  label=${LABELS[$((index - 1))]}
  [ -n "$label" ] || label=${screenshot##*/}
  safe_label=$(sanitize_label "$label")
  [ -n "$safe_label" ] || safe_label="smoke-$index"
  ext=$(file_ext "$screenshot")
  case "$ext" in
    png|jpg|jpeg|webp|gif) ;;
    *) fail "unsupported screenshot extension for $screenshot; expected png/jpg/jpeg/webp/gif" ;;
  esac
  dest=$(printf '%s/%02d-%s.%s' "$ASSET_DIR" "$index" "$safe_label" "$ext")
  if [ "$DRY_RUN" -eq 0 ]; then
    [ -f "$screenshot" ] || fail "screenshot not found: $screenshot"
    [ ! -L "$dest" ] || fail "asset destination must not be a symlink: $dest"
    cp "$screenshot" "$dest"
  fi
  durable_url="https://github.com/$REPO_SLUG/blob/$DURABLE_REF/$dest"
  preview_url="https://github.com/$REPO_SLUG/blob/$HEAD_REF/$dest"
  printf '%s\n' "- Source: \`$screenshot\`"
  printf '%s\n' "- Asset: \`$dest\`"
  printf '%s\n' "- Durable Markdown: [$label]($durable_url)"
  printf '%s\n\n' "- Source-branch preview: [$label preview]($preview_url)"
  index=$((index + 1))
done

if [ "$DRY_RUN" -eq 1 ]; then
  info "Dry run only; no files copied."
else
  info "Copied ${#SCREENSHOTS[@]} screenshot asset(s) under $ASSET_DIR"
fi
