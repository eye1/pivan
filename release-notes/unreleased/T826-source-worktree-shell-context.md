---
task: T826
pr: pending
category: Changed
release_note_required: true
---
- T826 — Pi RPC Bash calls now auto-expose task source worktree context after source setup, using `PIVAN_SOURCE_WORKTREE` for one-repo tasks and indexed `PIVAN_SOURCE_REPO_<N>_*` variables for multi-repo tasks.
  - Technical: source facts are derived from task-local Kanban metadata plus task-local worktree aliases and fail closed when aliases or required branch metadata are missing.
  - Risk/Migration: none; existing commands that ignore the new variables continue to work.
