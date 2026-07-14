---
task: T567
pr: pending
category: Changed
release_note_required: true
---
- T567 — Pivan now keeps canonical primary repository clones under its app-owned Application Support repositories root instead of inside the selected task workspace.
  - Technical: adds `PIVAN_REPOSITORIES_ROOT`, external repository discovery/watch/diff routing, and aligned bootstrap/task-worktree contributor tooling while retaining the separate app-owned worktrees root.
  - Risk/Migration: existing nested clones are not moved or discovered automatically; verify dirty/untracked/unpushed state and linked worktrees before manually transitioning or recloning.
