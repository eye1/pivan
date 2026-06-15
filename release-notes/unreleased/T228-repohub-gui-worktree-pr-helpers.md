---
task: T228
pr: pending
category: Added
release_note_required: true
---
- T228 — Added RepoHub GUI task worktree and PR helper scripts so agents use canonical absolute worktree paths and the local GitHub CLI-compatible create-then-view PR flow.
  - Technical: `scripts/task_worktree.sh` creates/verifies `repos/_worktrees/repohub-gui/<branch>` from `origin/main`; `scripts/task_pr.sh` avoids unsupported `gh pr create --json` and queries PR metadata with `gh pr view --json`.
  - Risk/Migration: none.
