---
task: T251
pr: pending
category: Added
release_note_required: true
---
- T251 — Added safe RepoHub GUI worktree leftover cleanup commands so agents can list and explicitly remove stale no-`.git` directories under `repos/_worktrees/repohub-gui/` without touching active worktrees.
  - Technical: extends `scripts/task_worktree.sh` with `--list-leftovers` and `--delete-leftovers`; cleanup preserves registered `git worktree list` entries and any child containing `.git`.
  - Risk/Migration: none.
