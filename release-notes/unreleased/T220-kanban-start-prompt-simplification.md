---
task: T220
pr: pending
category: Changed
release_note_required: true
---
- T220 — Simplified the Kanban task-start prompt so one-session runs rely on canonical RepoHub harness behavior, while keeping Kanban-specific task/run metadata, PR backlinking, transition-helper guidance, and terminal-verifier routing.
  - Technical: Removes duplicated inline E0007-only workflow wording and points terminalization through the workspace Kanban terminal verifier.
  - Risk/Migration: none.
